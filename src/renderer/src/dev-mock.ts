import type { SnapglassApi } from '../../shared/api'
import type { FeedbackSubmitInput } from '../../shared/feedback'
import type { OverlayInit, Settings, UpdateState } from '../../shared/types'
import type { ClipboardEntry, ClipboardSnapshot } from '../../shared/clipboard'

const initialSettings: Settings = {
  schemaVersion: 1,
  shortcut: 'F1',
  theme: 'system',
  language: 'zh-CN',
  launchAtLogin: false,
  onboardingCompleted: true,
  onboardingVersion: 2,
  skippedUpdateVersion: '',
  translationProvider: 'free',
  translationEndpoint: 'https://api.openai.com/v1',
  translationModel: 'gpt-4o-mini',
  translationTarget: 'zh-CN',
  clipboardHistoryEnabled: true,
  clipboardShortcut: 'Ctrl+Shift+V',
  clipboardLimit: 200,
  clipboardFreeDays: 2,
  clipboardProDays: 30,
  lastSaveDir: '',
  hasTranslationKey: false
}

/**
 * 背景：没有 Electron preload 时，浏览器无法访问真实设置和诊断 IPC。
 * 设计意图：只在开发环境且 preload 缺失时注入最小 mock，让渲染层可以独立做 UI 回归。
 * 关键约束：不进入生产 Electron 路径；不模拟截图/录制等高风险能力。
 */
const settings = { ...initialSettings }

let updateState: UpdateState = { status: 'idle' }
const updateListeners = new Set<(state: UpdateState) => void>()

function setUpdateState(patch: Partial<UpdateState>): UpdateState {
  updateState = { ...updateState, ...patch }
  for (const listener of updateListeners) listener(updateState)
  return updateState
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function createOverlayInit(): OverlayInit {
  const width = 1200
  const height = 800
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  if (context) {
    const gradient = context.createLinearGradient(0, 0, width, height)
    gradient.addColorStop(0, '#172033')
    gradient.addColorStop(1, '#334155')
    context.fillStyle = gradient
    context.fillRect(0, 0, width, height)
    context.fillStyle = '#e2e8f0'
    context.font = '28px sans-serif'
    context.fillText('Pixmint UI smoke canvas', 80, 110)
    context.fillStyle = 'rgba(255,255,255,0.12)'
    context.fillRect(80, 160, 500, 260)
    context.fillRect(640, 160, 460, 260)
  }
  return {
    displayId: 1,
    bounds: { x: 0, y: 0, width, height },
    scaleFactor: 1,
    imageDataUrl: canvas.toDataURL('image/png'),
    imageWidth: width,
    imageHeight: height,
    settings: { ...settings },
    spotlightAllowed: true,
    spotlightOn: true
  }
}

/** 剪贴板面板浏览器预览用的假数据，结构必须与主进程一致 */
function mockClipboardSnapshot(): ClipboardSnapshot {
  const now = Date.now()
  const entries = [
    { id: '1', type: 'text', text: '感谢您的确认，合同附件已在此邮件中，麻烦查收后回复。', source: 'Outlook', createdAt: now - 20000, pinned: true, sizeBytes: 82 },
    { id: '2', type: 'link', text: 'https://hugproducthub.top/pixmint/download?ref=xhs', source: 'Chrome', createdAt: now - 40000, pinned: true, sizeBytes: 53 },
    { id: '3', type: 'image', text: '图片', source: 'Pixmint', createdAt: now - 300000, pinned: false, imageWidth: 1240, imageHeight: 760, sizeBytes: 386 * 1024 },
    { id: '4', type: 'text', text: "SELECT id, name, created_at FROM users WHERE status = 'active' ORDER BY id DESC LIMIT 20;", source: 'Code', createdAt: now - 720000, pinned: false, sizeBytes: 95 },
    { id: '5', type: 'image', text: '图片', source: '微信', createdAt: now - 1560000, pinned: false, imageWidth: 680, imageHeight: 680, sizeBytes: 142 * 1024 },
    { id: '6', type: 'text', text: '周五下午三点，3 楼小会议室，产品评审。需要的同学请提前看完 PRD。', source: '微信', createdAt: now - 3600000, pinned: false, sizeBytes: 66 },
    { id: '7', type: 'file', text: 'C:/Users/Administrator/Desktop/2026-Q4 预算表.xlsx', files: ['C:/Users/Administrator/Desktop/2026-Q4 预算表.xlsx', 'C:/Users/Administrator/Desktop/报价单_v3.pdf'], source: 'explorer', createdAt: now - 7200000, pinned: false },
    { id: '8', type: 'link', text: 'https://github.com/anthropics/claude-code/issues/12345', source: 'Edge', createdAt: now - 10800000, pinned: false, sizeBytes: 55 }
  ] as ClipboardEntry[]
  return {
    entries,
    counts: {
      all: entries.length,
      pinned: entries.filter((e) => e.pinned).length,
      text: entries.filter((e) => e.type === 'text').length,
      image: entries.filter((e) => e.type === 'image').length,
      link: entries.filter((e) => e.type === 'link').length,
      file: entries.filter((e) => e.type === 'file').length
    },
    freeWindowDays: 2,
    proWindowDays: 30,
    pro: false
  }
}

const api = {
  settings: {
    get: async (): Promise<Settings> => ({ ...settings }),
    update: async (patch: Partial<Settings>): Promise<Settings> => {
      Object.assign(settings, patch)
      return { ...settings }
    },
    setTranslationKey: async (): Promise<boolean> => true,
    openWindow: (): void => {}
  },
  app: {
    platform: 'win32',
    version: async (): Promise<string> => '0.3.7-dev',
    contentReady: (): void => {}
  },
  diagnostics: {
    info: async () => ({
      version: '0.3.7-dev',
      platform: 'win32',
      logPath: 'D:\\AI project\\Pixmint\\test-results\\dev\\snapglass.log',
      crashReportsDir: 'D:\\AI project\\Pixmint\\test-results\\dev\\crash-reports',
      crashReportCount: 0,
      latestCrashFile: null,
      latestCrashAt: null,
      safeMode: false
    }),
    openLogFolder: async (): Promise<string> => '',
    openCrashFolder: async (): Promise<string> => '',
    flush: async (): Promise<void> => {},
    exportReport: async (): Promise<string | null> => null
  },
  feedback: {
    submit: async (input: FeedbackSubmitInput) => {
      await wait(650)
      return {
        status: 'sent',
        requestId: input.requestId,
        id: 'mock-feedback',
        attachments: input.attachments.length
          ? { uploaded: input.attachments.length, failed: 0 }
          : undefined
      }
    },
    onStatus: () => () => {}
  },
  updater: {
    getState: async (): Promise<UpdateState> => updateState,
    check: async (): Promise<UpdateState> => {
      setUpdateState({ status: 'checking', error: undefined })
      await wait(700)
      return setUpdateState({
        status: 'available',
        version: '0.4.1',
        sizeBytes: 119059768
      })
    },
    download: async (): Promise<UpdateState> => {
      const total = 119059768
      setUpdateState({
        status: 'downloading',
        version: '0.4.1',
        progress: { percent: 0, transferred: 0, total }
      })
      for (let percent = 10; percent <= 100; percent += 10) {
        await wait(120)
        setUpdateState({
          status: percent >= 100 ? 'verifying' : 'downloading',
          progress: {
            percent,
            transferred: Math.round((total * percent) / 100),
            total
          }
        })
      }
      await wait(200)
      return setUpdateState({
        status: 'downloaded',
        version: '0.4.1',
        progress: { percent: 100, transferred: total, total }
      })
    },
    install: async (): Promise<void> => {
      setUpdateState({ status: 'installing' })
    },
    onState: (callback: (state: UpdateState) => void) => {
      updateListeners.add(callback)
      return () => {
        updateListeners.delete(callback)
      }
    }
  },
  usage: {
    get: async () => ({
      pro: false,
      day: new Date().toISOString().slice(0, 10),
      limits: { ocr: 20, translate: 10, gif: 3, video: 1, spotlight: 2 },
      used: { ocr: 0, translate: 0, gif: 0, video: 0, spotlight: 0 },
      remaining: { ocr: 20, translate: 10, gif: 3, video: 1, spotlight: 2 }
    })
  },
  license: {
    status: async () => ({
      pro: false,
      plan: null,
      expiresAt: null,
      updateUntil: null,
      code: null,
      devicesUsed: 0,
      devicesMax: 3,
      needsRefresh: false,
      offline: false
    }),
    activate: async (code: string) => ({
      token: code,
      code,
      plan: 'pro' as const,
      expiresAt: null,
      devicesUsed: 1,
      devicesMax: 3
    }),
    restore: async () => null,
    refresh: async () => ({
      pro: false,
      plan: null,
      expiresAt: null,
      updateUntil: null,
      code: null,
      devicesUsed: 0,
      devicesMax: 3,
      needsRefresh: false,
      offline: false
    }),
    devices: async () => [],
    unbind: async () => {},
    trial: async (code: string) => ({
      token: code,
      code,
      plan: 'pro' as const,
      expiresAt: Date.now() + 7 * 86_400_000,
      devicesUsed: 1,
      devicesMax: 1
    })
  },
  referral: {
    progress: async () => ({ count: 7, active: true }),
    context: async () => ({
      shareUrl: 'https://pixmint.hugproducthub.top/download?ref=PM7K3QAZ',
      friendLaunch: false,
      count: 7
    }),
    openShare: async () => {}
  },
  purchase: {
    open: () => {},
    createOrder: async () => {
      throw new Error('浏览器预览不支持支付')
    },
    orderStatus: async () => ({ status: 'pending' as const }),
    referralQuote: async () => ({
      count: 7,
      priceCents: 5800,
      creditCents: 3500,
      amountCents: 2300,
      free: false
    }),
    claimShareReward: async () => {
      throw new Error('浏览器预览不支持领取')
    },
    resize: () => {}
  },
  clipboardHistory: {
    get: async () => mockClipboardSnapshot(),
    start: async () => mockClipboardSnapshot(),
    paste: async () => 'pasted' as const,
    copy: async () => {},
    pin: async () => mockClipboardSnapshot(),
    remove: async () => mockClipboardSnapshot(),
    clear: async () => mockClipboardSnapshot(),
    openWindow: () => {},
    close: () => {},
    onChanged: () => () => {},
    onRefresh: () => () => {}
  },
  recorder: {
    onCommand: () => () => {},
    begin: async () => ({ ok: false, message: 'browser preview' }),
    state: () => {},
    gifDone: () => {},
    videoBegin: async () => ({ ok: false }),
    videoChunk: () => {},
    videoDone: () => {},
    videoFailed: () => {},
    dismiss: () => {}
  },
  recorderControl: { ready: async () => {}, onState: () => () => {}, command: () => {} },
  recorderPreview: {
    ready: async () => null,
    readFile: async () => new Uint8Array(),
    save: async () => null,
    copy: async () => {},
    retry: () => {},
    close: () => {},
    openFolder: () => {}
  },
  overlay: {
    ready: async (): Promise<OverlayInit> => createOverlayInit(),
    warmEditDone: () => {},
    onCommand: () => () => {},
    onInit: () => () => {},
    onPrepare: () => () => {},
    onReset: () => () => {},
    onWarmEdit: () => () => {},
    prepared: () => {},
    rendererReady: () => {},
    heartbeat: () => {},
    setSpotlightPref: () => {},
    windowAt: async () => null,
    complete: () => {},
    cancel: () => {}
  }
} as unknown as SnapglassApi

if (!window.snapglass) {
  window.snapglass = api
}
