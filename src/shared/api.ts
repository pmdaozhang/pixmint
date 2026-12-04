import type {
  GifDoneMeta,
  OverlayCompletePayload,
  OverlayInit,
  OcrResult,
  OcrInit,
  PinEditLayout,
  PinInit,
  Rect,
  RecorderBeginPayload,
  RecorderBeginResult,
  RecorderCommand,
  RecorderControlCommand,
  RecorderPreviewInfo,
  RecorderState,
  RecorderStatePatch,
  Settings,
  DiagnosticsInfo,
  TestIdentity,
  TestIdentityState,
  UpdateState,
  VideoDoneMeta,
  WordCardEntry
} from './types'
import type {
  FeedbackStatusEvent,
  FeedbackSubmitInput,
  FeedbackSubmitResult
} from './feedback'
import type {
  LicenseActivation,
  LicenseDevice,
  LicenseStatus,
  ManualOrder,
  ManualOrderResult,
  PaymentProvider,
  PurchaseOrder,
  PurchaseOrderResult,
  ReferralQuote
} from './license'
import type { UsageEvaluation, UsageFeature, UsageView } from './usage'
import type { ReferralProgress } from './referral'
import type { ClipboardPasteResult, ClipboardSnapshot } from './clipboard'

export interface SnapglassApi {
  overlay: {
    ready(): Promise<OverlayInit | null>
    onInit(callback: (init: OverlayInit) => void): () => void
    onPrepare(callback: (settings: Settings) => void): () => void
    onReset(callback: () => void): () => void
    onWarmEdit(callback: (bounds: Rect) => void): () => void
    prepared(): void
    warmEditDone(): void
    rendererReady(): void
    heartbeat(): void
    /** 记住用户手动切换的聚光灯开关，下次 F1 沿用 */
    setSpotlightPref(value: boolean): void
    windowAt(x: number, y: number): Promise<Rect | null>
    complete(payload: OverlayCompletePayload): void
    cancel(): void
  }
  pin: {
    ready(): Promise<PinInit | null>
    close(): void
    copy(): Promise<void>
    save(): Promise<string | null>
    recognizeText(): Promise<OcrResult | null>
    setOpacity(opacity: number): Promise<number>
    zoom(direction: 1 | -1): Promise<{ width: number; height: number }>
    dragStart(): void
    dragMove(dx: number, dy: number): void
    dragEnd(): void
    contextMenu(): void
                setEditMode(active: boolean): Promise<PinEditLayout | null>
                commitEdit(imageBytes: Uint8Array): Promise<boolean>
  }
  settings: {
    get(): Promise<Settings>
    update(patch: Partial<Settings>): Promise<Settings>
    setTranslationKey(key: string): Promise<boolean>
    openWindow(): void
  }
  ocr: {
    ready(): Promise<OcrInit | null>
    close(): void
    openSettings(): void
    resize(height: number): void
  }
  translation: {
    translate(text: string, target?: 'zh-CN' | 'en-US'): Promise<string>
  }
  dictionary: {
    lookup(word: string): Promise<WordCardEntry | null>
  }
  clipboard: {
    writeText(text: string): Promise<void>
  }
  clipboardHistory: {
    /** 读已保存的列表（不触发剪贴板监听） */
    get(): Promise<ClipboardSnapshot>
    /** 开始监听并立即同步一次系统剪贴板，返回最新列表 */
    start(): Promise<ClipboardSnapshot>
    /** 写回系统剪贴板并让条目排到最前；图片缺少本地副本时返回 image-unavailable */
    paste(id: string): Promise<ClipboardPasteResult>
    /** 只复制不改变窗口 */
    copy(id: string): Promise<void>
    pin(id: string): Promise<ClipboardSnapshot>
    remove(id: string): Promise<ClipboardSnapshot>
    clear(): Promise<ClipboardSnapshot>
    /** 打开面板（截图工具条等入口调用，主进程已打开时只重新显示） */
    openWindow(): void
    /** 关闭面板并停止监听 */
    close(): void
    onChanged(callback: (snapshot: ClipboardSnapshot) => void): () => void
    /** 面板每次重新显示时触发，渲染层据此清空搜索/筛选并重新同步 */
    onRefresh(callback: () => void): () => void
  }
  recorder: {
    begin(payload: RecorderBeginPayload): Promise<RecorderBeginResult>
    state(patch: RecorderStatePatch): void
    gifDone(bytes: Uint8Array, meta: GifDoneMeta): void
    videoBegin(meta: VideoDoneMeta): Promise<void>
    videoChunk(chunk: ArrayBuffer): void
    videoDone(meta: VideoDoneMeta): void
    videoFailed(message: string): void
    dismiss(): void
    onCommand(callback: (command: RecorderCommand) => void): () => void
  }
  recorderControl: {
    ready(): Promise<RecorderState | null>
    onState(callback: (state: RecorderState) => void): () => void
    command(command: RecorderControlCommand): void
  }
  recorderPreview: {
    ready(): Promise<RecorderPreviewInfo | null>
    readFile(): Promise<Uint8Array>
    save(): Promise<string | null>
    copy(): Promise<string>
    retry(): void
    close(): void
    openFolder(): void
  }
  app: {
    platform: string
    version(): Promise<string>
    /** 设置窗/购买窗首帧渲染完成后通知主进程显示窗口。 */
    contentReady(): void
  }
  diagnostics: {
    info(): Promise<DiagnosticsInfo>
    openLogFolder(): Promise<string>
    openCrashFolder(): Promise<string>
    flush(): Promise<void>
    disableSafeMode(): Promise<boolean>
    exportReport(): Promise<string | null>
  }
  feedback: {
    submit(input: FeedbackSubmitInput): Promise<FeedbackSubmitResult>
    onStatus(callback: (event: FeedbackStatusEvent) => void): () => void
  }
  updater: {
    getState(): Promise<UpdateState>
    check(): Promise<UpdateState>
    download(): Promise<UpdateState>
    install(): Promise<void>
    onState(callback: (state: UpdateState) => void): () => void
  }
  whatsNew: {
    resize(height: number): void
    minimize(): void
  }
  usage: {
    get(): Promise<UsageView>
    /** 仅开发版：真实走一次额度门禁（会扣次数、超限弹购买窗）；打包版返回 null。 */
    testConsume(feature: UsageFeature, onExceeded?: boolean): Promise<UsageEvaluation | null>
  }
  license: {
    status(): Promise<LicenseStatus>
    activate(code: string): Promise<LicenseActivation>
    restore(): Promise<LicenseStatus | null>
    refresh(): Promise<LicenseStatus>
    devices(): Promise<LicenseDevice[]>
    unbind(deviceHash: string): Promise<void>
    trial(inviteCode: string): Promise<LicenseActivation>
    /** 开发版「测试身份」当前档位；打包版 enabled 为 false。 */
    testIdentity(): Promise<TestIdentityState>
    /** 切换到不限制 / 免费 / 会员，立即生效（打包版无效）。 */
    setTestIdentity(value: TestIdentity): Promise<TestIdentityState>
    /** 主进程切换身份后通知设置窗刷新（返回取消订阅）。 */
    onTestIdentityChanged(callback: () => void): () => void
    /** 授权状态变化（支付成功、续签、退款）后触发，返回取消订阅。 */
    onChanged(callback: () => void): () => void
  }
  referral: {
    /** 分享进度（已计有效次数 + 活动是否进行中），分享弹框与购买页共用 */
    progress(): Promise<ReferralProgress>
    /** 本次是否由好友分享链接安装启动；分享弹框据此决定文案 */
    context(): Promise<{ shareUrl: string; friendLaunch: boolean; count: number }>
    /** 购买页「分享得会员」：打开与托盘同一个分享弹框，以购买窗为父窗口 */
    openShare(): Promise<void>
  }
  purchase: {
    open(feature?: UsageFeature): void
    createOrder(
      plan: 'monthly' | 'yearly' | 'lifetime',
      provider: PaymentProvider
    ): Promise<PurchaseOrder>
    orderStatus(orderId: string, orderToken: string): Promise<PurchaseOrderResult>
    createManualOrder(
      plan: 'monthly' | 'yearly' | 'lifetime',
      provider: PaymentProvider
    ): Promise<ManualOrder>
    /** 分享抵扣报价（服务端按分享次数算好折后价）；失败返回 null 时按原价展示 */
    referralQuote(): Promise<ReferralQuote | null>
    /** 分享满 12 次：跳过付款直接领取终身版 */
    claimShareReward(): Promise<LicenseActivation>
    submitManualOrder(orderId: string, orderToken: string): Promise<ManualOrder>
    manualOrderStatus(orderId: string, orderToken: string): Promise<ManualOrderResult>
    resize(height: number, width?: number): void
  }
}
