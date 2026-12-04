import { app, clipboard, nativeImage } from 'electron'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { ClipboardEntry, ClipboardPasteResult, ClipboardSnapshot } from '../../shared/clipboard'
import type { SettingsStore } from '../settings-store'
import { logDiagnostic } from '../diagnostics'
import type { Language } from '../../shared/i18n'
import {
  clearEntries,
  createEntry,
  DEFAULT_CLIPBOARD_LIMIT,
  entryKey,
  filterEntries,
  insertEntry,
  removeEntry,
  snapshot,
  togglePin,
  touchEntry,
  type RawClipboardCapture
} from './history'

/**
 * 背景：剪贴板历史要同时处理系统剪贴板轮询、写回、缩略图落盘和渲染层通知，
 * 这些副作用不该塞进 IPC 注册或窗口代码。
 * 设计意图：服务只依赖 settingsStore 和几个回调，窗口/IPC 在 index.ts 里组装。
 * 关键约束：
 *  - 自己写回剪贴板时记下内容指纹，下一次轮询直接忽略，避免粘贴后内容跳到最前造成混乱。
 *  - 只在窗口可见或用户按下快捷键时读剪贴板，不常驻高频轮询。
 *  - 缩略图只存缩小后的版本；图片原图仍保留在系统剪贴板里，粘贴时直接读系统剪贴板。
 */

const THUMB_WIDTH = 120
const THUMB_POLL_MS = 1800
// 图片条目在历史里保留最近几张原图的磁盘副本，供"粘贴图片"使用；其余只留缩略图。
const MAX_IMAGE_COPIES = 8

export interface ClipboardServiceDeps {
  settingsStore: SettingsStore
  /** 是否会员：免费用户只保留最近几天，会员按条数上限保留 */
  isPro: () => boolean
  dataDir: string
  onChanged: (snapshot: ClipboardSnapshot) => void
}

interface PersistedState {
  entries: ClipboardEntry[]
  keys: [string, string][]
}

function newId(): string {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`
}

/** 读取前台进程名，作为条目来源；失败时返回空串，不影响记录本身。 */
function foregroundProcessName(): Promise<string> {
  if (process.platform !== 'win32') return Promise.resolve('')
  return new Promise((resolve) => {
    const script =
      "Add-Type -Namespace W -Name U -MemberDefinition '[DllImport(\"user32.dll\")] public static extern System.IntPtr GetForegroundWindow(); [DllImport(\"user32.dll\")] public static extern uint GetWindowThreadProcessId(System.IntPtr h, out uint pid);'; $p=0; [void][W.U]::GetWindowThreadProcessId([W.U]::GetForegroundWindow(), [ref]$p); (Get-Process -Id $p -ErrorAction SilentlyContinue).ProcessName"
    execFile(
      'powershell',
      ['-NoProfile', '-NonInteractive', '-Command', script],
      { windowsHide: true, timeout: 1500 },
      (error, stdout) => resolve(error ? '' : stdout.trim())
    )
  })
}


/**
 * 读取剪贴板文本。Electron 默认会剥掉首尾空白，导致纯空格的复制结果被误判为"没读到"；
 * 这里关掉去空白，再自己做判断。
 */
async function readTextFromClipboard(): Promise<string> {
  // 必须用异步版：同步的 clipboard.readText 第一次调用时要在主线程里加载原生模块，
  // 截图刚出现时会把整个窗口卡住一两秒（用户实测"第一次点工具没反应"）。
  try {
    return await clipboard.readText()
  } catch {
    return ''
  }
}

/** 从 FileNameW 格式里取文件路径（NUL 分隔），没有该格式时返回空数组。 */
function readFilePaths(formats: string[]): string[] {
  if (!formats.includes('FileNameW')) return []
  try {
    const raw = (clipboard as unknown as { read?: (type: string) => unknown }).read?.('FileNameW')
    if (typeof raw !== 'string') return []
    return raw
      .split('\u0000')
      .map((part) => part.trim())
      .filter((part) => part.length > 0 && existsSync(part))
  } catch {
    return []
  }
}

export class ClipboardService {
  private entries: ClipboardEntry[] = []
  private keys = new Map<string, string>()
  private timer: NodeJS.Timeout | null = null
  private syncing: Promise<void> | null = null
  private lastText = ''
  private lastImageHash = ''
  private lastFiles = ''
  /** 最近一次读到的文本内容（用于"粘贴内容已经在剪贴板上就不再写回"的判断） */
  private lastTextFingerprint: string | null = null
  /** 本服务自己写回剪贴板时记下的指纹；轮询读到相同内容直接跳过 */
  private selfWrite: string | null = null
  private readonly statePath: string
  private readonly thumbDir: string
  private readonly imageDir: string

  constructor(private readonly deps: ClipboardServiceDeps) {
    this.statePath = join(deps.dataDir, 'clipboard.json')
    this.thumbDir = join(deps.dataDir, 'thumbs')
    this.imageDir = join(deps.dataDir, 'images')
    mkdirSync(this.thumbDir, { recursive: true })
    mkdirSync(this.imageDir, { recursive: true })
    this.load()
  }

  private get language(): Language {
    return this.deps.settingsStore.get().language
  }

  get enabled(): boolean {
    return this.deps.settingsStore.get().clipboardHistoryEnabled !== false
  }

  /** 免费窗口天数（会员恒为 Infinity，不按时间淘汰） */
  private freeWindowMs(): number {
    if (this.deps.isPro()) return Number.POSITIVE_INFINITY
    const days = this.deps.settingsStore.get().clipboardFreeDays || 2
    return days * 24 * 60 * 60 * 1000
  }

  /**
   * 删掉超出保留期的条目（置顶同样受时间限制，避免置顶绕过会员权益）。
   * 返回是否有条目被删除，方便调用方决定是否落盘。
   */
  private pruneExpired(): boolean {
    const windowMs = this.freeWindowMs()
    if (!Number.isFinite(windowMs)) return false
    const cutoff = Date.now() - windowMs
    const kept = this.entries.filter((entry) => entry.createdAt >= cutoff)
    if (kept.length === this.entries.length) return false
    const keptIds = new Set(kept.map((entry) => entry.id))
    for (const entry of this.entries) if (!keptIds.has(entry.id)) this.removeFiles(entry)
    for (const [key, id] of this.keys) if (!keptIds.has(id)) this.keys.delete(key)
    this.entries = kept
    return true
  }

  snapshot(): ClipboardSnapshot {
    const settings = this.deps.settingsStore.get()
    const pro = this.deps.isPro()
    return {
      ...snapshot(pro ? this.entries : this.entries.filter((entry) => entry.createdAt >= Date.now() - this.freeWindowMs())),
      freeWindowDays: settings.clipboardFreeDays,
      proWindowDays: settings.clipboardProDays,
      pro
    }
  }

  /** 有窗口打开时开始轮询，窗口关闭后停止，空闲时不占 CPU。 */
  watch(): void {
    if (this.timer || !this.enabled) return
    this.poll()
    this.timer = setInterval(() => this.poll(), THUMB_POLL_MS)
    this.timer.unref?.()
  }

  unwatch(): void {
    if (!this.timer) return
    clearInterval(this.timer)
    this.timer = null
  }

  /** 设置切换后调用：关闭时停止轮询；开启时如果正有窗口在等，由外层调用 watch。 */
  applySettings(): void {
    if (!this.enabled) this.unwatch()
  }

  private async capture(): Promise<RawClipboardCapture | null> {
    try {
      // 资源管理器复制文件时系统里同时有带路径的文本和文件列表；先读文本，
      // 能直接识别就按文字/链接记录，避免"复制文件"反而优先走了文件分支。
      const text = await readTextFromClipboard()
      if (text.trim()) return { kind: 'text', text }

      const formats = clipboard.availableFormats()
      const files = readFilePaths(formats)
      if (files.length > 0) return { kind: 'files', files }

      if (formats.some((format) => format.startsWith('image/'))) {
        const image = await clipboard.readImage()
        if (!image.isEmpty()) {
          return {
            kind: 'image',
            imageBytes: image.toPNG(),
            imageWidth: image.getSize().width,
            imageHeight: image.getSize().height
          }
        }
      }
    } catch (error) {
      logDiagnostic('clipboard', `capture failed: ${String(error)}`, 'warn')
    }
    return null
  }

  /** 立即同步一次系统剪贴板并等待完成；打开面板时调用，保证刚复制的内容马上出现。 */
  async syncNow(): Promise<void> {
    if (this.pruneExpired()) {
      this.save()
      this.emit()
    }
    if (this.syncing) {
      await this.syncing
      return
    }
    this.syncing = this.poll().finally(() => {
      this.syncing = null
    })
    await this.syncing
  }

  private async poll(): Promise<void> {
    if (!this.enabled) {
      this.unwatch()
      return
    }
    if (this.pruneExpired()) this.save()
    const capture = await this.capture()
    if (!capture) return
    const fingerprint =
      capture.kind === 'text'
        ? `t:${capture.text}`
        : capture.kind === 'files'
          ? `f:${(capture.files ?? []).join('|')}`
          : `i:${createHash('sha1').update(capture.imageBytes ?? Buffer.alloc(0)).digest('hex')}`
    if (fingerprint === this.selfWrite) return
    if (fingerprint === this.lastFingerprint()) return

    const source = await foregroundProcessName()
    const entry = createEntry(capture, { id: newId(), now: Date.now(), source })
    if (!entry) return
    if (entry.type === 'image') {
      this.writeThumbnail(entry, capture.imageBytes as Buffer)
      this.trimImageCopies(entry.id)
      this.writeImageCopy(entry, capture.imageBytes as Buffer)
    }
    if (entry.type === 'file' && entry.files?.length) {
      // 文件条目用系统给的大图标当缩略图；取不到就只显示文件名
      const icon = await nativeImage
        .createThumbnailFromPath(entry.files[0], { width: 256, height: 256 })
        .catch(() => null)
      if (icon && !icon.isEmpty()) this.writeThumbnail(entry, icon.toPNG())
    }
    const key = entryKey(entry, fingerprint.slice(2))
    const limit = this.deps.settingsStore.get().clipboardLimit || DEFAULT_CLIPBOARD_LIMIT
    const inserted = this.insertRemovingVictims(entry, key, limit)
    this.entries = inserted
    this.setLastFingerprint(fingerprint)
    this.save()
    this.emit()
  }

  private lastFingerprint(): string {
    return `${this.lastText}\u0001${this.lastImageHash}\u0001${this.lastFiles}`
  }

  private setLastFingerprint(fingerprint: string): void {
    if (fingerprint.startsWith('t:')) {
      this.lastText = fingerprint
      this.lastTextFingerprint = fingerprint.slice(2)
      this.lastImageHash = ''
      this.lastFiles = ''
    } else if (fingerprint.startsWith('i:')) {
      this.lastTextFingerprint = null
      this.lastImageHash = fingerprint
      this.lastText = ''
      this.lastFiles = ''
    } else {
      this.lastTextFingerprint = null
      this.lastFiles = fingerprint
      this.lastText = ''
      this.lastImageHash = ''
    }
  }

  private insertRemovingVictims(entry: ClipboardEntry, key: string, limit: number): ClipboardEntry[] {
    const before = new Set(this.entries.map((item) => item.id))
    const result = insertEntry(this.entries, entry, key, this.keys, limit)
    this.keys = result.keys
    for (const previous of this.entries) {
      if (before.has(previous.id) && !result.entries.some((item) => item.id === previous.id)) {
        this.removeFiles(previous)
      }
    }
    return result.entries
  }

  private writeThumbnail(entry: ClipboardEntry, png: Buffer): void {
    try {
      const image = nativeImage.createFromBuffer(png)
      if (image.isEmpty()) return
      const size = image.getSize()
      const scaled =
        size.width > THUMB_WIDTH
          ? image.resize({ width: THUMB_WIDTH, quality: 'good' })
          : image
      const file = join(this.thumbDir, `${entry.id}.png`)
      writeFileSync(file, scaled.toPNG())
      entry.thumbnail = `snapglass-media://clip/thumb/${entry.id}.png`
    } catch (error) {
      logDiagnostic('clipboard', `thumbnail failed: ${String(error)}`, 'warn')
    }
  }

  private writeImageCopy(entry: ClipboardEntry, png: Buffer): void {
    try {
      writeFileSync(join(this.imageDir, `${entry.id}.png`), png)
    } catch (error) {
      logDiagnostic('clipboard', `image copy failed: ${String(error)}`, 'warn')
    }
  }

  /** 只保留最近的几张原图副本；更早的图片条目仍可查看缩略图，但粘贴时会提示重新复制。 */
  private trimImageCopies(newestId: string): void {
    // 新条目还没进历史，所以从现有图片里裁掉超出上限的部分，给新副本腾位置
    const images = this.entries.filter((item) => item.type === 'image' && item.id !== newestId)
    for (const old of images.slice(MAX_IMAGE_COPIES - 1)) {
      rmSync(join(this.imageDir, `${old.id}.png`), { force: true })
    }
  }

  private removeFiles(entry: ClipboardEntry): void {
    rmSync(join(this.thumbDir, `${entry.id}.png`), { force: true })
    rmSync(join(this.imageDir, `${entry.id}.png`), { force: true })
  }

  /** 缩略图与图片副本的磁盘路径，供自定义协议读取。 */
  resolveMediaPath(kind: 'thumb' | 'image', file: string): string | null {
    if (!/^[a-z0-9]+\.png$/i.test(file)) return null
    const dir = kind === 'thumb' ? this.thumbDir : this.imageDir
    return join(dir, file)
  }

  /**
   * 粘贴：写回系统剪贴板后由渲染层请求窗口关闭，焦点回到之前的应用再发 Ctrl+V。
   * 置顶和最近使用排在前面，方便用户连续插入常用内容。
   */
  paste(id: string): ClipboardPasteResult {
    const entry = this.entries.find((item) => item.id === id)
    if (!entry) return 'empty'
    const alreadyOnClipboard = this.isCurrentClipboardContent(entry)
    if (entry.type === 'image') {
      const copy = join(this.imageDir, `${entry.id}.png`)
      const source = existsSync(copy) ? copy : null
      if (source) {
        const image = nativeImage.createFromBuffer(readFileSync(source))
        if (!image.isEmpty()) {
          if (!alreadyOnClipboard) {
            clipboard.writeImage(image)
            this.selfWrite = `i:${createHash('sha1').update(image.toPNG()).digest('hex')}`
          }
        } else {
          return 'image-unavailable'
        }
      } else {
        return 'image-unavailable'
      }
    } else if (entry.type === 'file' && entry.files?.length) {
      const listing = entry.files.map((file) => `"${file}"`).join(',')
      // Explorer 复制文件时剪贴板里同时有路径和 FileDrop；PowerShell 写入路径后资源管理器可粘贴
      const writer = (clipboard as unknown as { write?: (data: Record<string, string>) => void })
        .write
      try {
        if (writer) writer({ 'FileNameW': `${entry.files.join('\u0000')}\u0000` })
        else throw new Error('clipboard.write unavailable')
      } catch {
        execFile(
          'powershell',
          [
            '-NoProfile',
            '-NonInteractive',
            '-Command',
            `Set-Clipboard -LiteralPath @(${entry.files.map((file) => `'${file.replace(/'/g, "''")}'`).join(',')})`
          ],
          { windowsHide: true, timeout: 3000 },
          (error) => {
            if (error) logDiagnostic('clipboard', `file paste failed: ${listing}`, 'warn')
          }
        )
      }
      this.selfWrite = `f:${entry.files.join('|')}`
    } else {
      const text = entry.text ?? ''
      if (!alreadyOnClipboard) {
        clipboard.writeText(text)
        this.selfWrite = `t:${text}`
      }
    }
    this.entries = touchEntry(this.entries, id, Date.now())
    this.save()
    this.emit()
    return 'pasted'
  }

  /** 粘贴前判断内容是否已经在系统剪贴板上；是则不写回，历史顺序保持不动。 */
  private isCurrentClipboardContent(entry: ClipboardEntry): boolean {
    try {
      if (entry.type === 'image') {
        const copy = join(this.imageDir, `${entry.id}.png`)
        if (!existsSync(copy)) return false
        return this.lastImageHash === `i:${createHash('sha1').update(readFileSync(copy)).digest('hex')}`
      }
      if (entry.type === 'file') return false
      return entry.text === (this.lastTextFingerprint ?? '')
    } catch {
      return false
    }
  }

  /**
   * 外部（截图、钉图、视频预览）主动记一条图片历史。
   * 背景：这些内容不一定会经过系统剪贴板轮询，但恰恰是用户最想找回的。
   * 关键约束：写入后登记指纹，避免下一次轮询再记一遍重复条目。
   */
  recordImage(png: Buffer, width: number, height: number, source: string): void {
    if (!this.enabled) return
    const entry = createEntry(
      { kind: 'image', imageBytes: png, imageWidth: width, imageHeight: height },
      { id: newId(), now: Date.now(), source }
    )
    if (!entry) return
    this.writeThumbnail(entry, png)
    this.trimImageCopies(entry.id)
    this.writeImageCopy(entry, png)
    const key = entryKey(entry, createHash('sha1').update(png).digest('hex'))
    const limit = this.deps.settingsStore.get().clipboardLimit || DEFAULT_CLIPBOARD_LIMIT
    this.entries = this.insertRemovingVictims(entry, key, limit)
    this.setLastFingerprint(key)
    this.save()
    this.emit()
  }

  copyOnly(id: string): void {
    const entry = this.entries.find((item) => item.id === id)
    if (!entry) return
    this.paste(id)
  }

  togglePin(id: string): void {
    this.entries = togglePin(this.entries, id)
    this.save()
    this.emit()
  }

  remove(id: string): void {
    const entry = this.entries.find((item) => item.id === id)
    if (entry) this.removeFiles(entry)
    this.entries = removeEntry(this.entries, id)
    for (const [key, value] of this.keys) if (value === id) this.keys.delete(key)
    this.save()
    this.emit()
  }

  clear(): void {
    const { kept, removed } = clearEntries(this.entries)
    for (const entry of removed) this.removeFiles(entry)
    for (const [key, value] of this.keys) {
      if (!kept.some((entry) => entry.id === value)) this.keys.delete(key)
    }
    this.entries = kept
    this.save()
    this.emit()
  }

  /** 渲染层自带筛选；主进程也提供一份，便于将来在托盘里展示数量。 */
  filter(filter: Parameters<typeof filterEntries>[1]): ClipboardEntry[] {
    return filterEntries(this.entries, filter)
  }

  downloadThumbnailPath(id: string): string | null {
    return this.resolveMediaPath('thumb', `${id}.png`)
  }

  private emit(): void {
    this.deps.onChanged(this.snapshot())
  }

  private load(): void {
    try {
      if (!existsSync(this.statePath)) return
      const data = JSON.parse(readFileSync(this.statePath, 'utf8')) as PersistedState
      if (!Array.isArray(data.entries)) return
      this.entries = data.entries
      this.keys = new Map(Array.isArray(data.keys) ? data.keys : [])
    } catch (error) {
      logDiagnostic('clipboard', `load failed: ${String(error)}`, 'warn')
      this.entries = []
      this.keys = new Map()
    }
  }

  private save(): void {
    try {
      writeFileSync(
        this.statePath,
        JSON.stringify({ entries: this.entries, keys: [...this.keys] } satisfies PersistedState),
        'utf8'
      )
    } catch (error) {
      logDiagnostic('clipboard', `save failed: ${String(error)}`, 'warn')
    }
  }

  dispose(): void {
    this.unwatch()
  }

  get dataDirectory(): string {
    return app.getPath('userData')
  }
}

/** 让 IPC 注册层拿到的类型是完整实现，而不是"某个带方法的对象"。 */
export type ClipboardApi = Pick<
  ClipboardService,
  | 'snapshot'
  | 'watch'
  | 'unwatch'
  | 'applySettings'
  | 'paste'
  | 'copyOnly'
  | 'togglePin'
  | 'remove'
  | 'clear'
  | 'resolveMediaPath'
  | 'dispose'
>
