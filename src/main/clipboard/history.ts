import type { ClipboardEntry, ClipboardFilter, ClipboardItemType, ClipboardSnapshot } from '../../shared/clipboard'

/**
 * 背景：剪贴板历史需要"去重、置顶、上限、筛选"这类规则，但它们和窗口、系统剪贴板无关，
 * 放进主进程服务里会和 IPC 混在一起，也没法单独测试。
 * 设计意图：这里只放纯函数，服务层负责取系统剪贴板、写回、通知渲染层。
 * 关键约束：同一内容再次复制时移到最前并刷新时间，不新增一条；置顶条目在超限时最后才被淘汰。
 */

export const DEFAULT_CLIPBOARD_LIMIT = 500
// 文本最多存这么长，避免复制大段日志时把历史上限撑爆；完整内容仍在系统剪贴板里。
const MAX_TEXT_LENGTH = 100_000

/** 超过这个大小不保存缩略图，只记一条占位，防止连续复制大图把磁盘塞满。 */
export const MAX_THUMBNAIL_BYTES = 1_500_000

export interface RawClipboardCapture {
  kind: 'text' | 'image' | 'files'
  text?: string
  /** 主进程里解码好的 PNG 原始字节；缩略图在磁盘层再压缩 */
  imageBytes?: Buffer
  imageWidth?: number
  imageHeight?: number
  files?: string[]
}

export interface CreateEntryOptions {
  id: string
  now: number
  source: string
  limit?: number
}

const URL_RE = /^(https?:\/\/|www\.)\S+$/i

export function detectTextKind(text: string): ClipboardItemType {
  return URL_RE.test(text.trim()) ? 'link' : 'text'
}

/**
 * 把一次系统剪贴板读取转成历史条目；返回 null 表示不值得记录（空文本、空文件）。
 * 图片条目此时只带 imageBytes，缩略图路径由磁盘层补上。
 */
export function createEntry(
  capture: RawClipboardCapture,
  options: CreateEntryOptions
): ClipboardEntry | null {
  const base = {
    id: options.id,
    createdAt: options.now,
    pinned: false,
    source: options.source
  }
  if (capture.kind === 'text') {
    // 保留原文（含首尾换行，代码片段粘贴后缩进不乱），只有全是空白时才认为不值得记录
    const text = capture.text ?? ''
    if (!text.trim()) return null
    return {
      ...base,
      type: detectTextKind(text),
      text: text.slice(0, MAX_TEXT_LENGTH),
      sizeBytes: Buffer.byteLength(text, 'utf8')
    }
  }
  if (capture.kind === 'files') {
    const files = (capture.files ?? []).filter(Boolean)
    if (files.length === 0) return null
    return {
      ...base,
      type: 'file',
      text: files.join('\n'),
      files,
      sizeBytes: 0
    }
  }
  if (!capture.imageBytes || capture.imageBytes.length === 0) return null
  if (!capture.imageWidth || !capture.imageHeight) return null
  return {
    ...base,
    type: 'image',
    text: '图片',
    imageWidth: capture.imageWidth,
    imageHeight: capture.imageHeight,
    sizeBytes: capture.imageBytes.length
  }
}

/** 去重用的键：同一段文字、同一张图片内容、同一组文件都算同一条。 */
export function entryKey(entry: ClipboardEntry, imageHash?: string): string {
  if (entry.type === 'image') return `image:${imageHash ?? entry.thumbnail ?? entry.id}`
  if (entry.type === 'file') return `file:${(entry.files ?? []).join('\u0000')}`
  return `text:${entry.text ?? ''}`
}

/**
 * 插入新条目：同一内容已在历史里就去掉旧的，把新的放到最前；
 * 再按上限淘汰最旧的，置顶条目不参与淘汰，仅在所有都是置顶时才按时间淘汰。
 */
export function insertEntry(
  entries: ClipboardEntry[],
  entry: ClipboardEntry,
  key: string,
  keys: Map<string, string>,
  limit: number = DEFAULT_CLIPBOARD_LIMIT
): { entries: ClipboardEntry[]; keys: Map<string, string> } {
  const nextKeys = new Map(keys)
  const existingId = nextKeys.get(key)
  const rest = existingId ? entries.filter((item) => item.id !== existingId) : entries.slice()
  const next = [entry, ...rest]
  nextKeys.set(key, entry.id)

  while (next.length > limit) {
    let victim = -1
    for (let i = next.length - 1; i >= 0; i -= 1) {
      if (!next[i].pinned) {
        victim = i
        break
      }
    }
    if (victim < 0) victim = next.length - 1
    const [removed] = next.splice(victim, 1)
    for (const [k, id] of nextKeys) {
      if (id === removed.id) nextKeys.delete(k)
    }
  }
  return { entries: next, keys: nextKeys }
}

/** 把条目移到最前并刷新时间；用于"再次粘贴"让最近用过的排到前面。 */
export function touchEntry(entries: ClipboardEntry[], id: string, now: number): ClipboardEntry[] {
  const index = entries.findIndex((item) => item.id === id)
  if (index < 0) return entries
  const next = entries.slice()
  const [entry] = next.splice(index, 1)
  next.unshift({ ...entry, createdAt: now })
  return next
}

export function togglePin(entries: ClipboardEntry[], id: string): ClipboardEntry[] {
  return entries.map((item) => (item.id === id ? { ...item, pinned: !item.pinned } : item))
}

export function removeEntry(entries: ClipboardEntry[], id: string): ClipboardEntry[] {
  return entries.filter((item) => item.id !== id)
}

/** 清空：置顶保留；返回被删掉的条目，方便调用方顺带删除缩略图文件。 */
export function clearEntries(entries: ClipboardEntry[]): {
  kept: ClipboardEntry[]
  removed: ClipboardEntry[]
} {
  return {
    kept: entries.filter((item) => item.pinned),
    removed: entries.filter((item) => !item.pinned)
  }
}

export function filterEntries(entries: ClipboardEntry[], filter: ClipboardFilter): ClipboardEntry[] {
  const query = filter.query?.trim().toLowerCase() ?? ''
  return entries.filter((item) => {
    if (filter.type !== 'all' && item.type !== filter.type) return false
    if (filter.pinnedOnly && !item.pinned) return false
    if (!query) return true
    const haystack = `${item.text ?? ''} ${item.source ?? ''} ${(item.files ?? []).join(' ')}`.toLowerCase()
    return haystack.includes(query)
  })
}

export function snapshot(entries: ClipboardEntry[]): Omit<ClipboardSnapshot, 'freeWindowDays' | 'proWindowDays' | 'pro'> {
  return {
    entries,
    counts: {
      all: entries.length,
      pinned: entries.filter((item) => item.pinned).length,
      text: entries.filter((item) => item.type === 'text').length,
      image: entries.filter((item) => item.type === 'image').length,
      link: entries.filter((item) => item.type === 'link').length,
      file: entries.filter((item) => item.type === 'file').length
    }
  }
}

/** 标题栏用的来源名：进程名去掉 .exe，拿不到时返回空串。 */
export function normalizeSourceName(raw: string | undefined | null): string {
  if (!raw) return ''
  const base = raw.replace(/\\/g, '/').split('/').pop() ?? raw
  return base.replace(/\.exe$/i, '').trim()
}
