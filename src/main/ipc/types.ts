import type { BrowserWindow } from 'electron'
import type { UsageFeature } from '../../shared/usage'
import type { ClipboardService } from '../clipboard/service'
import type { FeedbackService } from '../feedback'
import type { IdentityTest } from '../identity-test'
import type { LicenseService } from '../license/service'
import type { PlatformServices } from '../platform'
import type { ReferralService } from '../referral-service'
import type { RecorderManager } from '../recording'
import type { SecretStore } from '../secret-store'
import type { SettingsStore } from '../settings-store'
import type { UsageService } from '../services/usage-service'
import type { OcrManager } from '../windows/ocr'
import type { OverlayManager } from '../windows/overlay'
import type { PinManager } from '../windows/pin'

/**
 * 背景：IPC 注册从 index.ts 拆出后，各域模块需要同一批服务实例。
 * 设计意图：用显式依赖对象代替模块级全局变量，方便以后替换成插件宿主。
 * 关键约束：这里只声明依赖，不创建实例；生命周期仍由 index.ts 的 initServices 负责。
 */
export interface IpcContext {
  preloadPath: string
  settingsStore: SettingsStore
  /** 剪贴板历史服务：窗口关闭时不轮询，打开剪贴板窗口时由 IPC 触发 watch */
  clipboardService: ClipboardService
  secretStore: SecretStore
  overlayManager: OverlayManager
  pinManager: PinManager
  ocrManager: OcrManager
  recorderManager: RecorderManager
  feedbackService: FeedbackService
  platformServices: PlatformServices
  usageService: UsageService
  licenseService: LicenseService
  /** 开发版「测试身份」开关；打包版 enabled 恒为 false，IPC 直接拒绝修改。 */
  identityTest: () => IdentityTest
  referralService: ReferralService
  applySystemSettings: () => void
  openSettingsWindow: () => void
  /** 打开剪贴板历史面板（截图工具条、托盘、快捷键共用同一实例） */
  openClipboardWindow: () => void
  openPurchaseWindow: (feature?: UsageFeature) => void
  /** 打开分享弹框；parent 为发起窗口（购买窗），用于关闭时一并收起 */
  openShareWindow: (parent?: BrowserWindow) => void
}
