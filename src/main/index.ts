import {
  app,
  BrowserWindow,
  globalShortcut,
  nativeTheme,
  net,
  powerMonitor,
  protocol,
  safeStorage,
  screen,
  session,
  Tray
} from 'electron'
import { mkdirSync, readFileSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import type { RecorderMode, Settings, UpdateState } from '../shared/types'
import { FeedbackService } from './feedback'
import { SettingsStore } from './settings-store'
import { SecretStore } from './secret-store'
import {
  buildTrayMenu,
  createTray,
  setTrayDownloading,
  trayTooltip,
  type TrayActions
} from './tray'
import { OverlayManager } from './windows/overlay'
import { PinManager } from './windows/pin'
import { OcrManager } from './windows/ocr'
import { WindowSnapHelper } from './window-snap'
import { createPlatformServices, type PlatformServices } from './platform'
import { createSettingsWindow } from './windows/settings-window'
import { createOnboardingWindow } from './windows/onboarding-window'
import { createFeedbackWindow, sendFeedbackStatus } from './windows/feedback-window'
import { createWhatsNewWindow } from './windows/whats-new-window'
import { createPurchaseWindow } from './windows/purchase-window'
import { closeShareWindow, createShareWindow } from './windows/share-window'
import { createClipboardWindow, destroyClipboardWindow, isClipboardWindowVisible } from './windows/clipboard-window'
import { ClipboardService } from './clipboard/service'
import { sendClipboardChanged } from './ipc/clipboard'
import { DeviceIdStore } from './license/device-id'
import { LicenseStore, safeStorageCipher } from './license/store'
import { LicenseService } from './license/service'
import { ReferralStore } from './referral-store'
import { ReferralService, licenseCodeGetter } from './referral-service'
import { UsageStore } from './usage-store'
import { UsageService } from './services/usage-service'
import type { UsageFeature } from '../shared/usage'
import { StatusToast } from './windows/status-toast'
import { RecorderManager } from './recording'
import { enableSafeMode, hasUncleanSession, safeModeRequested } from './safe-mode'
import { addBreadcrumb } from './breadcrumbs'
import { installCrashHandlers } from './crash-report'
import { diagnosticsPath, flushDiagnosticsSync, logDiagnostic } from './diagnostics'
import { installWebContentsSecurity, isTrustedAppUrl } from './security'
import { startMetricsSampling, stopMetricsSampling } from './metrics'
import { disposeUpdater, initUpdater } from './updater'
import { notify } from './image-utils'
import { t } from '../shared/i18n'
import { ocrWorker } from './ocr/remote'
import { registerIpc } from './ipc'
import { flags, isAutomationRun, isOcrFileSmoke } from './runtime/flags'
import {
  handleOverlayComplete,
  startCapture as startCaptureFlow,
  type CaptureDeps
} from './services/capture-service'
import { CaptureGate } from './services/capture-gate'
import type { SmokeContext } from './runtime/smoke'
import {
  runCaptureSmoke,
  runFastCaptureSmoke,
  runOcrFileSmoke,
  runOcrSmoke,
  runOcrSoak,
  runOverlaySmoke,
  runPrepareSmoke,
  runSmokeTest
} from './runtime/smoke'

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'snapglass-media',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      stream: true
    }
  }
])

/**
 * 背景：沙箱/便携环境可能禁止写 AppData，但测试和现场诊断仍需要 userData。
 * 设计意图：允许通过环境变量显式指定数据目录，不改变默认安装行为。
 * 关键约束：必须在读取 safe-mode、settings、diagnostics 之前设置；目录不可写时仍交给上层报错。
 */
const userDataOverride = process.env.PIXMINT_USER_DATA_DIR?.trim()
if (userDataOverride) {
  mkdirSync(userDataOverride, { recursive: true })
  app.setPath('userData', userDataOverride)
  app.setPath('sessionData', userDataOverride)
}

const INSTALL_REF_FILE = 'install-ref.txt'

/**
 * 安装器把自身命令行写到 userData（文件名里带 --ref=），首启在这里补读。
 * 读不到返回空串；文件不存在是正常情况。
 */
function readInstallRef(): string {
  try {
    return readFileSync(join(app.getPath('userData'), INSTALL_REF_FILE), 'utf8')
  } catch {
    return ''
  }
}

function clearInstallRef(): void {
  try {
    unlinkSync(join(app.getPath('userData'), INSTALL_REF_FILE))
  } catch {
    // 文件不存在或已被清理
  }
}

const hadUncleanSession = hasUncleanSession()
if (hadUncleanSession) {
  enableSafeMode('上次截图/录制会话未正常结束')
}
const safeModeThisRun = safeModeRequested() || hadUncleanSession
installCrashHandlers()
addBreadcrumb('app', 'boot', {
  safeMode: safeModeThisRun,
  platform: process.platform,
  arch: process.arch
})
if (process.platform === 'win32') {
  // MediaRecorder 的硬件 H.264 编码在部分 NVIDIA 驱动上会卡死整个桌面；
  // 软件编码牺牲一点 CPU，换取录制不再把系统拖入无响应。
  app.commandLine.appendSwitch('disable-accelerated-video-encode')
}
if (safeModeThisRun) {
  // 兼容模式彻底关闭 GPU 合成，透明全屏覆盖层和录制编码都走软件路径。
  app.disableHardwareAcceleration()
}

/** 当前引导版本；升级后低于该值时展示一次新版引导。 */
const ONBOARDING_VERSION = 2
const statusToast = new StatusToast()

let settingsStore: SettingsStore
let secretStore: SecretStore
let overlayManager: OverlayManager
let pinManager: PinManager
let ocrManager: OcrManager
let recorderManager: RecorderManager
let clipboardService: ClipboardService
let windowSnap: WindowSnapHelper
let platformServices: PlatformServices
let feedbackService: FeedbackService
let deviceIdStore: DeviceIdStore
let licenseStore: LicenseStore
let licenseService: LicenseService
let referralStore: ReferralStore
let referralService: ReferralService
let usageStore: UsageStore
let usageService: UsageService
let tray: Tray | null = null
let trayActions: TrayActions | null = null
let updateState: UpdateState = { status: 'idle' }
let preloadPath = ''
const captureGate = new CaptureGate()

function refreshTrayMenu(): void {
  if (tray && trayActions) {
    tray.setContextMenu(buildTrayMenu(trayActions, settingsStore.get().language, updateState))
    tray.setToolTip(trayTooltip(updateState))
  }
}

/** 下载/校验阶段让托盘图标显示红色下载箭头，进入安装前恢复普通图标。 */
function syncTrayDownloadState(): void {
  if (!tray) return
  setTrayDownloading(
    tray,
    updateState.status === 'downloading' || updateState.status === 'verifying'
  )
}

function applySystemSettings(): void {
  const settings = settingsStore.get()
  nativeTheme.themeSource = settings.theme
  // 未打包的开发版不写开机自启：登录项会指向 electron.exe 且不带应用路径，
  // 开机时只会拉起 Electron 默认欢迎页。安装版仍按用户设置注册。
  if (app.isPackaged) {
    app.setLoginItemSettings({ openAtLogin: settings.launchAtLogin })
  }
  // 语言切换、授权状态变化后立即重建托盘菜单，不必重启应用
  refreshTrayMenu()
  registerShortcut(settings)
  clipboardService?.applySettings()
}

function registerShortcut(settings: Settings): void {
  globalShortcut.unregisterAll()
  try {
    // 诊断：记录快捷键回调真正进入主进程的时间。F1 到截图的耗时里，
    // 这一段（按键 → 回调）之前完全没有日志，慢的时候会被误判成截图链路慢。
    const ok = globalShortcut.register(settings.shortcut, () => {
      logDiagnostic('main', `shortcut ${settings.shortcut} fired ${Date.now()}`)
      void startCapture()
    })
    if (!ok) {
      notify(
        t(settings.language, '快捷键 {key} 注册失败，可能已被占用', {
          key: settings.shortcut
        })
      )
    }
    // 剪贴板历史和截图快捷键分开注册：一个失败不影响另一个。
    if (settings.clipboardHistoryEnabled) {
      const clipboardOk = globalShortcut.register(settings.clipboardShortcut, () => {
        openClipboardHistory()
      })
      if (!clipboardOk) {
        notify(
          t(settings.language, '快捷键 {key} 注册失败，可能已被占用', {
            key: settings.clipboardShortcut
          })
        )
      }
    }
  } catch {
    notify(t(settings.language, '快捷键 {key} 无效', { key: settings.shortcut }))
  }
}

/**
 * 打开剪贴板历史：已打开时再按一次快捷键就收起。
 * 关闭面板时停止监听剪贴板，空闲时不读系统剪贴板。
 */
function openClipboardHistory(): void {
  if (!settingsStore.get().clipboardHistoryEnabled) return
  if (isClipboardWindowVisible()) {
    destroyClipboardWindow()
    clipboardService.unwatch()
    return
  }
  const window = createClipboardWindow(preloadPath, () => clipboardService.unwatch())
  // 面板是复用的：每次显示都让渲染层重新拉一次最新列表并立即同步剪贴板
  window.once('show', () => {
    if (!window.isDestroyed()) window.webContents.send('clipboard-history:refresh')
  })
}

/**
 * 诊断：主进程事件循环卡顿。Windows 会把没有可见窗口的托盘进程降级调度，
 * 或主线程被同步任务堵住时，全局快捷键回调和所有 IPC 都会排队。
 * 每秒打一次点，实际间隔超过 1.15 秒就记一条 warn，直接暴露这段不可见的延迟。
 */
function startMainLoopLagProbe(): void {
  let last = Date.now()
  const timer = setInterval(() => {
    const now = Date.now()
    const lag = now - last - 1000
    last = now
    if (lag > 150) {
      logDiagnostic('main', `event loop lag ${lag}ms`, 'warn')
    }
  }, 1000)
  timer.unref?.()
}

function captureDeps(): CaptureDeps {
  return {
    overlayManager,
    ocrManager,
    pinManager,
    recorderManager,
    platformServices,
    settingsStore,
    secretStore,
    statusToast,
    usageService,
    getTray: () => tray,
    isFastCaptureSmoke: flags.fastCaptureSmoke,
    clipboardHistoryEnabled: () => settingsStore.get().clipboardHistoryEnabled,
    recordClipboardImage: (png, width, height) =>
      clipboardService?.recordImage(png, width, height, 'Pixmint')
  }
}

function smokeContext(): SmokeContext {
  return {
    preloadPath,
    settingsStore,
    secretStore,
    overlayManager,
    ocrManager,
    platformServices,
    startCapture
  }
}

async function startCapture(mode?: RecorderMode, force = false): Promise<void> {
  // 截图流程期间连续按 F1 直接忽略，避免多个 prepare/start 互相清状态；
  // 覆盖层已经显示后 gate 已释放，再按 F1 仍然按原来的“关闭覆盖层”处理。
  return captureGate.run(() => startCaptureFlow(captureDeps(), mode, force))
}

function initServices(): void {
  settingsStore = new SettingsStore()
  secretStore = new SecretStore()
  preloadPath = join(__dirname, '../preload/index.js')
  pinManager = new PinManager(preloadPath, settingsStore)
  ocrManager = new OcrManager(preloadPath, () => createSettingsWindow(preloadPath))
  windowSnap = new WindowSnapHelper()
  platformServices = createPlatformServices(windowSnap)
  overlayManager = new OverlayManager(
    preloadPath,
    () => settingsStore.get(),
    (payload, capture, parentWindow) =>
      handleOverlayComplete(captureDeps(), payload, capture, parentWindow),
    () => {},
    (message) => {
      recorderManager?.abortSession()
      if (message) notify(message)
    }
  )
  recorderManager = new RecorderManager(preloadPath, {
    setOverlayRecordingMode: (id, active, interactive) =>
      overlayManager.setRecordingMode(id, active, interactive),
    hideRecordingOverlay: (id) => overlayManager.hideRecordingOverlay(id),
    hideOverlay: () => overlayManager.hideAll(),
    getLanguage: () => settingsStore.get().language,
    getSettingsStore: () => settingsStore
  })
  clipboardService = new ClipboardService({
    settingsStore,
    // 只在授权服务就绪后判断会员；开发版若用 PIXMINT_DEV_LICENSE=pro 强制会员，这里同样生效
    isPro: () => {
      if (licenseService) return licenseService.isPro()
      return !app.isPackaged && process.env.PIXMINT_DEV_LICENSE === 'pro'
    },
    dataDir: join(app.getPath('userData'), 'clipboard'),
    // 历史变化只推给剪贴板窗口；窗口没开时 onChanged 的接收方为空
    onChanged: (next) => sendClipboardChanged(BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && w.getTitle() === 'Pixmint 剪贴板历史') ?? null, next)
  })
  deviceIdStore = new DeviceIdStore(join(app.getPath('userData'), 'device.json'))
  licenseStore = new LicenseStore(
    join(app.getPath('userData'), 'license.json'),
    safeStorageCipher(safeStorage)
  )
  licenseService = new LicenseService({
    store: licenseStore,
    deviceId: () => deviceIdStore.get(),
    onChange: () => refreshTrayMenu(),
    // 开发版默认是免费用户；需要预览会员页时设置 PIXMINT_DEV_LICENSE=pro。
    // 打包发布版恒为 false。
    devPro: !app.isPackaged && process.env.PIXMINT_DEV_LICENSE === 'pro',
    fetchImpl: (url, init) =>
      net.fetch(url, init as RequestInit) as unknown as Promise<{
        ok: boolean
        status: number
        json(): Promise<unknown>
      }>
  })
  // 分享减会员费：进度存内存文件，未购用户也能看到；购买页通过 IPC 读写
  referralStore = new ReferralStore(join(app.getPath('userData'), 'referral.json'))
  referralService = new ReferralService({
    store: referralStore,
    deviceId: () => deviceIdStore.get(),
    fetchImpl: (url, init) =>
      net.fetch(url, init as RequestInit) as unknown as Promise<{
        ok: boolean
        status: number
        json(): Promise<unknown>
      }>,
    licenseCode: () => licenseCodeGetter(licenseService)(),
    onChange: () => refreshTrayMenu()
  })
  usageStore = new UsageStore(join(app.getPath('userData'), 'usage.json'))
  usageService = new UsageService({
    store: usageStore,
    license: licenseService,
    // 源码运行（开发版）不限制次数，方便自测；打包发布版恢复每日额度。
    // PIXMINT_ENFORCE_QUOTA=1 用于让自动化测试在开发版里也验证限制逻辑。
    devUnlimited: !app.isPackaged && process.env.PIXMINT_ENFORCE_QUOTA !== '1',
    onExceeded: (feature: UsageFeature) => {
      overlayManager.hideAll()
      createPurchaseWindow(preloadPath, feature)
    }
  })
  // 聚光灯按 F1 次数计：每次会话开始记一次；开 init 时读取本会话是否还有额度。
  // 注意 activateSession 在发送 overlay:init 之前执行，所以这里读到的已含本次。
  let spotlightAllowedForSession = true
  overlayManager.setSessionAccess({
    noteCapture: () => {
      // 记录本次是否在额度内（在扣之前判断），供随后发送的 overlay:init 使用。
      spotlightAllowedForSession = usageService.consume('spotlight', false).allowed
    },
    spotlightAllowed: () => spotlightAllowedForSession
  })
  session.defaultSession.setPermissionRequestHandler((contents, permission, callback) => {
    if (!isTrustedAppUrl(contents.getURL())) {
      callback(false)
      return
    }
    callback(permission === 'media' || permission === 'display-capture')
  })
  session.defaultSession.setPermissionCheckHandler((contents, permission, requestingOrigin) => {
    if (!contents || !isTrustedAppUrl(requestingOrigin || contents.getURL())) return false
    const name = String(permission)
    return name === 'media' || name === 'display-capture'
  })
  protocol.handle('snapglass-media', (request) => {
    const url = new URL(request.url)
    // 剪贴板的缩略图 / 图片副本：snapglass-media://clip/thumb/<id>.png
    if (url.hostname === 'clip') {
      const filePath = clipboardService.resolveMediaPath(
        url.pathname.startsWith('/image/') ? 'image' : 'thumb',
        decodeURIComponent(url.pathname.replace(/^\/(image|thumb)\//, ''))
      )
      if (!filePath) return new Response('Not found', { status: 404 })
      return net.fetch(pathToFileURL(filePath).toString())
    }
    const filePath = decodeURIComponent(url.searchParams.get('path') ?? '')
    if (!filePath || !recorderManager.isAllowedFile(filePath)) {
      return new Response('Not found', { status: 404 })
    }
    return net.fetch(pathToFileURL(filePath).toString())
  })
  platformServices.capture.prewarm()
  platformServices.windowQuery.prewarm()
  // 睡眠/休眠经常把常驻 PowerShell 助手一起带走。唤醒后主动重启，
  // 避免用户醒来第一次按 F1 才触发冷启动或回退。
  powerMonitor.on('resume', () => {
    logDiagnostic('main', 'system resumed; prewarming sidecars')
    platformServices.capture.prewarm()
    platformServices.windowQuery.prewarm()
  })
  feedbackService = new FeedbackService({ onStatus: sendFeedbackStatus })
  feedbackService.start()
  registerIpc({
    preloadPath,
    settingsStore,
    clipboardService,
    secretStore,
    overlayManager,
    pinManager,
    ocrManager,
    recorderManager,
    feedbackService,
    platformServices,
    usageService,
    licenseService,
    referralService,
    applySystemSettings,
    openSettingsWindow: () => createSettingsWindow(preloadPath),
    openClipboardWindow: () => openClipboardHistory(),
    openShareWindow: (parent) => {
      // 和托盘入口一致：先同步一次进度，弹框先渲染本地缓存
      void referralService.sync().catch(() => {})
      createShareWindow(preloadPath, parent)
    },
    openPurchaseWindow: (feature) => {
      overlayManager.hideAll()
      createPurchaseWindow(preloadPath, feature)
    }
  })
  applySystemSettings()
  if (!app.isPackaged && process.env.PIXMINT_DEV_LICENSE === 'free') {
    // 开发版强制免费：跳过 refresh / 按设备恢复授权，否则本机的真实终身授权会把菜单又变成会员
  } else if (licenseStore.get().token) {
    void licenseService.refresh().catch((error: unknown) => {
      logDiagnostic('license', `refresh failed: ${String(error)}`, 'warn')
    })
  } else {
    // 支付后立刻关掉应用的用户，下次启动按设备自动恢复授权。
    void licenseService.restoreByDevice().catch((error: unknown) => {
      logDiagnostic('license', `restore failed: ${String(error)}`, 'debug')
    })
  }
  // 好友从分享链接安装：ref 可能来自启动参数，也可能来自安装器写在 userData 的命令行文件。
  // 服务端按设备去重，重复启动/登录自启只会被忽略，不会重复计次。
  const argvFriendCode = referralService.friendRefArg(process.argv)
  const installRefCode = argvFriendCode ? null : referralService.friendCode(readInstallRef())
  const friendCode = argvFriendCode ?? installRefCode
  referralService.detectFriendLaunch(process.argv, installRefCode)
  if (friendCode) {
    void referralService
      .registerFriend(friendCode)
      .then((payload) => {
        // 网络失败（null）时保留安装 ref，下次启动再试；成功或 retryLater 都可清掉。
        if (payload !== null) clearInstallRef()
        return referralService.sync(true)
      })
      .catch((error: unknown) => {
        logDiagnostic('referral', `friend register failed: ${String(error)}`, 'warn')
      })
  } else {
    // 没有可用的安装 ref，清掉安装器留下的空命令行文件
    clearInstallRef()
    // 之前因分享者额度已满被推迟的好友登记：每次启动排队补记
    void referralService.flushPendingFriend().catch(() => {})
  }
  initUpdater({
    onAvailable: (version) => {
      if (settingsStore.get().skippedUpdateVersion === version) return
      createWhatsNewWindow(preloadPath)
    },
    onState: (state) => {
      updateState = state
      refreshTrayMenu()
      syncTrayDownloadState()
    }
  })
  app.on('web-contents-created', (_event, contents) => {
    installWebContentsSecurity(contents)
    contents.on('console-message', (event) => {
      // 高频 info 日志会放大磁盘和主进程开销，只保留 warning/error 作为诊断信号。
      if (event.level === 'error') {
        logDiagnostic('renderer', `${event.level}: ${event.message}`, 'error')
      } else if (event.level === 'warning') {
        logDiagnostic('renderer', `${event.level}: ${event.message}`, 'warn')
      }
    })
  })
  logDiagnostic('main', `Pixmint ${app.getVersion()} started`)
  startMainLoopLagProbe()
  console.log('DIAGNOSTICS_LOG', diagnosticsPath())
  if (safeModeThisRun) {
    notify(
      t(
        settingsStore.get().language,
        '上次截图/录制异常退出，已启用兼容模式'
      )
    )
  }
}

function openStartupWindow(): void {
  if (!preloadPath) return
  if (settingsStore.get().onboardingVersion < ONBOARDING_VERSION) {
    createOnboardingWindow(preloadPath)
    settingsStore.update({
      onboardingCompleted: true,
      onboardingVersion: ONBOARDING_VERSION
    })
    return
  }
  createSettingsWindow(preloadPath)
}

function registerLifecycle(): void {
  app.on('activate', () => {
    if (!isAutomationRun() && preloadPath) openStartupWindow()
  })

  app.on('before-quit', () => {
    addBreadcrumb('app', 'before-quit')
    statusToast.hide()
    disposeUpdater()
    ocrWorker.dispose()
    globalShortcut.unregisterAll()
    pinManager?.destroyAll()
    ocrManager?.destroyAll()
    recorderManager?.destroyAll()
    clipboardService?.dispose()
    destroyClipboardWindow()
    overlayManager?.destroyAll()
    feedbackService?.dispose()
    platformServices.dispose()
    tray?.destroy()
    closeShareWindow()
    tray = null
    stopMetricsSampling()
    flushDiagnosticsSync()
  })

  app.on('window-all-closed', () => {
    // 托盘常驻应用不因窗口关闭而退出
  })
}

if (!isAutomationRun() && !app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', (_event, argv) => {
    // 浏览器重复打开 .exe 时带的 ref 交给单例进程处理，避免被直接丢弃
    const code = referralService?.friendRefArg(argv)
    if (code) {
      void referralService.registerFriend(code).then(() => referralService.sync(true)).catch(() => {})
      return
    }
    if (!isAutomationRun() && preloadPath) openStartupWindow()
  })

  app.whenReady().then(() => {
    if (isOcrFileSmoke) {
      void runOcrFileSmoke(flags.ocrFileSmokePath)
      return
    }
    if (flags.soakOcr) {
      void runOcrSoak()
      return
    }
    initServices()
    if (flags.settingsE2e) {
      createSettingsWindow(preloadPath)
      return
    }
    if (flags.onboardingE2e) {
      createOnboardingWindow(preloadPath)
      return
    }
    if (flags.feedbackE2e) {
      createFeedbackWindow(preloadPath)
      return
    }
    if (flags.shareE2e) {
      createShareWindow(preloadPath)
      return
    }
    if (flags.firstShareE2e) {
      // 完全走用户路径：托盘「分享」点击回调，本机此前没有任何分享码
      trayActions = {
        onCapture: () => {},
        onSettings: () => {},
        onUpgrade: () => {},
        onFeedback: () => {},
        getShare: () => referralService.progress(),
        onShare: () => createShareWindow(preloadPath),
        onQuit: () => app.quit(),
        isPro: () => false
      }
      createShareWindow(preloadPath)
      return
    }
    if (flags.purchaseShareE2e) {
      // 购买页分享卡：等首帧读完缓存、后台同步落地后再打开购买窗，E2E 断言稳定
      referralService.shareUrl()
      void referralService.sync(true).finally(() => createPurchaseWindow(preloadPath))
      return
    }
    if (flags.whatsNewE2e) {
      createWhatsNewWindow(preloadPath, 'whats-new?version=0.8.0')
      return
    }
    if (flags.purchaseE2e) {
      createPurchaseWindow(preloadPath, 'ocr')
      return
    }
    if (flags.overlaySmoke) {
      runOverlaySmoke(smokeContext(), false)
      return
    }
    if (flags.overlayOcrSmoke) {
      runOverlaySmoke(smokeContext(), true)
      return
    }
    if (flags.ocrSmoke) {
      void runOcrSmoke(smokeContext(), 'ocr')
      return
    }
    if (flags.ocrTranslateSmoke) {
      void runOcrSmoke(smokeContext(), 'translate')
      return
    }
    if (flags.prepareSmoke) {
      runPrepareSmoke(smokeContext())
      return
    }
    if (flags.fastCaptureSmoke) {
      void runFastCaptureSmoke(smokeContext())
      return
    }
    if (flags.captureSmoke) {
      void runCaptureSmoke(smokeContext())
      return
    }
    if (flags.smokeTest) {
      runSmokeTest(smokeContext())
      return
    }
    startMetricsSampling()
    trayActions = {
      onCapture: () => {
        void startCapture()
      },
      onClipboard: () => openClipboardHistory(),
      isClipboardEnabled: () => settingsStore.get().clipboardHistoryEnabled,
      onSettings: () => createSettingsWindow(preloadPath),
      onUpgrade: () => {
        overlayManager.hideAll()
        createPurchaseWindow(preloadPath)
      },
      onFeedback: () => createFeedbackWindow(preloadPath),
      getShare: () => {
        // 已购用户不再展示活动；活动结束后菜单项整体消失
        if (licenseService.isPro()) return null
        const progress = referralService.progress()
        return progress.active ? progress : null
      },
      onShare: () => {
        // 弹框先渲染本地缓存，同步一次后 1.2 秒内自动刷新进度
        void referralService.sync().catch(() => {})
        createShareWindow(preloadPath)
      },
      onShowUpdate: () => createWhatsNewWindow(preloadPath),
      onQuit: () => app.quit(),
      isPro: () => licenseService.isPro()
    }
    tray = createTray(trayActions, settingsStore.get().language)
    syncTrayDownloadState()
    if (flags.debugTrayMenu) {
      setTimeout(() => tray?.popUpContextMenu(), 500)
    }
    notify(
      t(
        settingsStore.get().language,
        'Pixmint 已启动，右键托盘图标打开设置'
      )
    )
    if (flags.showSettings || settingsStore.get().onboardingVersion < ONBOARDING_VERSION) {
      openStartupWindow()
    }
    const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
    const displayInfo = {
      id: display.id,
      bounds: display.bounds,
      scaleFactor: display.scaleFactor
    }
    overlayManager.prewarm([displayInfo])
    void overlayManager.warmup(displayInfo)
    if (flags.captureOnce) {
      setTimeout(() => {
        void startCapture()
      }, 1200)
    }
    console.log(
      'STARTUP_VISIBLE_WINDOWS',
      BrowserWindow.getAllWindows().filter((window) => window.isVisible()).length
    )
  })

  registerLifecycle()
}
