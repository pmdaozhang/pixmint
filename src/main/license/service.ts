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
} from '../../shared/license'
import type { LicenseRecord, LicenseStore } from './store'
import { verifyToken } from './token'

const REFRESH_GRACE_MS = 30 * 24 * 60 * 60 * 1000

export interface LicenseFetchResponse {
  ok: boolean
  status: number
  json(): Promise<unknown>
}

export type LicenseFetch = (
  url: string,
  init?: {
    method?: string
    headers?: Record<string, string>
    body?: string
    signal?: AbortSignal
  }
) => Promise<LicenseFetchResponse>

export interface LicenseServiceOptions {
  store: LicenseStore
  deviceId: () => string
  apiBase?: string
  fetchImpl: LicenseFetch
  now?: () => number
  /** 授权状态变化（激活、续签成功、退款清空）后回调，用于刷新托盘菜单。 */
  onChange?: () => void
  /**
   * 开发版模拟终身会员，只用于预览会员 UI；由主进程按 !app.isPackaged 注入，
   * 打包发布版永远为 false。不写本地授权文件，也不请求授权服务。
   * 传函数时每次读取都重新判断，供设置页「测试身份」开关即时切换。
   */
  devPro?: boolean | (() => boolean)
  /**
   * 开发版「测试身份」选免费时：传入这份授权的获得时间，返回是否屏蔽。
   * 开关优先级最高——开关生效之后拿到的授权（包括付费后）一律按免费显示；
   * 开关之前就有的授权照常生效。只有开发版会读取；打包版永远不屏蔽。
   */
  devFree?: (acquiredAt: number) => boolean
  /**
   * 「测试身份」开关是否生效：仅开发版为 true。false（正式发版）时 devPro / devFree 一律忽略，
   * 完全按本地真实授权显示。
   */
  identityActive?: () => boolean
}

export class LicenseApiError extends Error {
  constructor(
    message: string,
    readonly code: string,
    readonly status: number
  ) {
    super(message)
    this.name = 'LicenseApiError'
  }
}

interface ActivationResponse {
  token: string
  code: string
  plan: 'pro'
  expiresAt: number | null
  devicesUsed: number
  devicesMax: number
}

interface RefreshResponse {
  token: string
  expiresAt: number | null
  devicesUsed?: number
  devicesMax?: number
}

interface RestoreResponse extends ActivationResponse {}

interface OrderResponse {
  orderId: string
  orderToken: string
  qrSvg?: string
  payUrl?: string
  expiresAt: number
}

interface OrderStatusResponse {
  status: 'pending' | 'paid' | 'expired' | 'refunded'
  code?: string
  token?: string
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

export class LicenseService {
  private readonly apiBase: string
  private readonly now: () => number
  private refreshing: Promise<LicenseStatus> | null = null

  constructor(private readonly options: LicenseServiceOptions) {
    this.apiBase = (
      options.apiBase ??
      process.env.PIXMINT_LICENSE_URL?.trim() ??
      'https://data.hugproducthub.top/api/v1'
    ).replace(/\/$/, '')
    this.now = options.now ?? Date.now
  }

  /** 「测试身份」开关是否生效：打包版恒为 false，开关与相关逻辑全部不参与。 */
  private get identityControlled(): boolean {
    return this.options.identityActive?.() === true
  }

  /** 开发版模拟会员是否生效；devPro 支持传函数，每次调用重新判断。 */
  private get devPro(): boolean {
    if (!this.identityControlled) return this.options.devPro === true
    return (this.options.devPro as () => boolean)() === true
  }

  /** 开发版选了免费，且这份授权是在开关生效之后拿到的：屏蔽（等同真实免费用户）。 */
  private masksAcquired(acquiredAt: number): boolean {
    return this.identityControlled && this.options.devFree?.(acquiredAt) === true
  }

  /** 免费身份下的状态：没有可用授权，等同真实免费用户。 */
  private freeStatus(): LicenseStatus {
    return {
      pro: false,
      plan: null,
      expiresAt: null,
      updateUntil: null,
      code: null,
      devicesUsed: 0,
      devicesMax: this.options.store.get().devicesMax ?? 3,
      needsRefresh: false,
      offline: false
    }
  }

  status(): LicenseStatus {
    // 测试身份选会员：模拟终身会员（支付后同样显示会员）
    if (this.devPro) return this.devStatus()
    const record = this.options.store.get()
    const now = this.now()
    // 测试身份开关优先级最高：开关生效后拿到的授权（含付费后的）按免费显示；切回会员即恢复
    if (record.token && this.masksAcquired(record.lastRefreshAt)) return this.freeStatus()
    if (!record.token) {
      return {
        pro: false,
        plan: null,
        expiresAt: null,
        updateUntil: null,
        code: record.code || null,
        devicesUsed: record.devicesUsed ?? 0,
        devicesMax: record.devicesMax ?? 3,
        needsRefresh: false,
        offline: false
      }
    }
    const verified = verifyToken(record.token, {
      now,
      deviceId: this.options.deviceId(),
      allowExpiredUntil: record.lastRefreshAt + REFRESH_GRACE_MS
    })
    if (!verified.ok || !verified.payload) {
      return {
        pro: false,
        plan: null,
        expiresAt: null,
        updateUntil: null,
        code: record.code || null,
        devicesUsed: record.devicesUsed ?? 0,
        devicesMax: record.devicesMax ?? 3,
        needsRefresh: false,
        offline: false,
        reason: verified.reason
      }
    }
    return {
      pro: true,
      plan: verified.payload.plan,
      expiresAt: verified.payload.exp,
      updateUntil: verified.payload.upd,
      code: record.code || null,
      devicesUsed: record.devicesUsed ?? 0,
      devicesMax: record.devicesMax ?? 3,
      needsRefresh: verified.needsRefresh,
      offline: verified.needsRefresh
    }
  }

  /** 开发版会员预览用的固定状态：终身有效、单设备、不落盘。 */
  private devStatus(): LicenseStatus {
    return {
      pro: true,
      plan: 'pro',
      expiresAt: null,
      updateUntil: null,
      code: 'PM261112-DEV1',
      devicesUsed: 1,
      devicesMax: 3,
      needsRefresh: false,
      offline: false
    }
  }

  isPro(): boolean {
    return this.status().pro
  }

  async activate(code: string): Promise<LicenseActivation> {
    const response = await this.request<ActivationResponse>('/license/activate', {
      code: code.trim(),
      deviceId: this.options.deviceId(),
      deviceName: process.platform
    })
    this.saveActivation(response)
    return {
      token: response.token,
      code: response.code,
      plan: 'pro',
      expiresAt: response.expiresAt,
      devicesUsed: response.devicesUsed,
      devicesMax: response.devicesMax
    }
  }

  async restoreByDevice(): Promise<LicenseStatus | null> {
    const record = this.options.store.get()
    try {
      const response = await this.request<RestoreResponse>('/license/by-device', {
        deviceId: this.options.deviceId()
      })
      this.saveActivation(response)
      return this.status()
    } catch (error) {
      if (error instanceof LicenseApiError && error.status === 404) return null
      if (record.token) return this.status()
      throw error
    }
  }

  async refresh(): Promise<LicenseStatus> {
    if (this.devPro) return this.devStatus()
    if (this.refreshing) return this.refreshing
    const record = this.options.store.get()
    if (!record.token) return this.status()
    this.refreshing = (async () => {
      let response: RefreshResponse
      try {
        response = await this.request<RefreshResponse>('/license/refresh', {
          token: record.token,
          deviceId: this.options.deviceId()
        })
      } catch (error) {
        // 退款/封禁后服务端返回 410，立即清掉本地授权，避免永久保留 Pro。
        if (
          error instanceof LicenseApiError &&
          (error.status === 410 || error.status === 401)
        ) {
          this.options.store.clear()
          this.options.onChange?.()
          return this.status()
        }
        throw error
      }
      this.options.store.save({
        token: response.token,
        lastRefreshAt: this.now(),
        devicesUsed: response.devicesUsed ?? record.devicesUsed,
        devicesMax: response.devicesMax ?? record.devicesMax
      })
      this.options.onChange?.()
      return this.status()
    })()
    try {
      return await this.refreshing
    } finally {
      this.refreshing = null
    }
  }

  async devices(): Promise<LicenseDevice[]> {
    if (this.devPro) {
      const now = Math.floor(this.now() / 1000)
      return [
        {
          deviceHash: '0'.repeat(64),
          name: 'Windows 预览设备',
          firstSeen: now - 24 * 60 * 60,
          lastSeen: now,
          current: true
        },
        {
          deviceHash: '1'.repeat(64),
          name: 'Windows 备用设备',
          firstSeen: now - 10 * 24 * 60 * 60,
          lastSeen: now - 3 * 24 * 60 * 60,
          current: false
        }
      ]
    }
    const record = this.options.store.get()
    if (!record.code) return []
    const response = await this.request<{ devices: LicenseDevice[] }>('/license/devices', {
      code: record.code,
      deviceId: this.options.deviceId()
    })
    const devices = Array.isArray(response.devices) ? response.devices : []
    this.options.store.save({ devicesUsed: devices.length })
    return devices
  }

  async unbind(deviceHash: string): Promise<void> {
    const record = this.options.store.get()
    if (!record.code) return
    await this.request('/license/unbind', {
      code: record.code,
      deviceId: this.options.deviceId(),
      targetDevice: deviceHash
    })
    await this.devices().catch(() => {})
  }

  async trial(inviteCode: string): Promise<LicenseActivation> {
    const response = await this.request<ActivationResponse>('/license/trial', {
      inviteCode: inviteCode.trim(),
      deviceId: this.options.deviceId(),
      deviceName: process.platform
    })
    this.saveActivation(response)
    return {
      token: response.token,
      code: response.code,
      plan: 'pro',
      expiresAt: response.expiresAt,
      devicesUsed: response.devicesUsed,
      devicesMax: response.devicesMax
    }
  }

  async createOrder(
    plan: 'monthly' | 'yearly' | 'lifetime',
    provider: PaymentProvider
  ): Promise<PurchaseOrder> {
    const response = await this.request<OrderResponse>('/pay/orders', {
      plan,
      provider,
      deviceId: this.options.deviceId(),
      appVersion: process.env.npm_package_version ?? ''
    })
    return response
  }

  async orderStatus(orderId: string, orderToken: string): Promise<PurchaseOrderResult> {
    const response = await this.request<OrderStatusResponse>(
      `/pay/orders/${encodeURIComponent(orderId)}?token=${encodeURIComponent(orderToken)}`,
      undefined,
      'GET'
    )
    if (response.status === 'paid' && response.token) {
      const record = this.options.store.get()
      const now = this.now()
      this.options.store.save({
        token: response.token,
        code: response.code ?? record.code,
        lastRefreshAt: now,
        lastSeenAt: now
      })
    }
    return response
  }

  async createManualOrder(
    plan: 'monthly' | 'yearly' | 'lifetime',
    provider: PaymentProvider
  ): Promise<ManualOrder> {
    // 带上激活码：已购用户换机时，分享抵扣要跟着账号走；金额仍由服务端按次数计算
    return this.request<ManualOrder>('/manual/orders', {
      plan,
      provider,
      deviceId: this.options.deviceId(),
      deviceName: process.platform,
      licenseCode: this.options.store.get().code || null
    })
  }

  /** 下单前的分享抵扣报价；拿不到时返回 null，页面按原价展示 */
  async referralQuote(): Promise<ReferralQuote | null> {
    try {
      return await this.request<ReferralQuote>('/referral/quote', {
        deviceId: this.options.deviceId(),
        licenseCode: this.options.store.get().code || null
      })
    } catch {
      // 报价只是展示用：网络失败时退回原价，不阻塞下单
      return null
    }
  }

  /** 分享次数已够时直接免费领取终身版，成功后落盘授权 */
  async claimShareReward(): Promise<LicenseActivation> {
    const response = await this.request<ActivationResponse>('/manual/claim', {
      deviceId: this.options.deviceId(),
      deviceName: process.platform,
      licenseCode: this.options.store.get().code || null
    })
    this.saveActivation(response)
    return {
      token: response.token,
      code: response.code,
      plan: 'pro',
      expiresAt: response.expiresAt,
      devicesUsed: response.devicesUsed,
      devicesMax: response.devicesMax
    }
  }

  async submitManualOrder(orderId: string, orderToken: string): Promise<ManualOrder> {
    return this.request<ManualOrder>(
      `/manual/orders/${encodeURIComponent(orderId)}/submit`,
      { token: orderToken }
    )
  }

  async manualOrderStatus(
    orderId: string,
    orderToken: string
  ): Promise<ManualOrderResult> {
    const response = await this.request<ManualOrderResult>(
      `/manual/orders/${encodeURIComponent(orderId)}?token=${encodeURIComponent(orderToken)}`,
      undefined,
      'GET'
    )
    if (response.status === 'paid' && response.token) {
      const record = this.options.store.get()
      const now = this.now()
      this.options.store.save({
        token: response.token,
        code: response.code ?? record.code,
        lastRefreshAt: now,
        lastSeenAt: now
      })
      // 与 saveActivation 一致：支付确认后立即通知设置/剪贴板窗刷新，不必等下次读取状态
      this.options.onChange?.()
    }
    return response
  }

  private saveActivation(response: ActivationResponse): void {
    const now = this.now()
    // 服务端返回的 code 只在首次发码/恢复时出现；缺省时保留原值。
    const patch: Partial<LicenseRecord> = {
      token: response.token,
      lastRefreshAt: now,
      lastSeenAt: now,
      devicesUsed: response.devicesUsed,
      devicesMax: response.devicesMax
    }
    if (response.code) patch.code = response.code
    this.options.store.save(patch)
    this.options.onChange?.()
  }

  private async request<T = unknown>(
    path: string,
    body: Record<string, unknown> | undefined,
    method: 'GET' | 'POST' = 'POST'
  ): Promise<T> {
    const url = `${this.apiBase}${path}`
    let response: LicenseFetchResponse
    try {
      response = await this.options.fetchImpl(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(12_000)
      })
    } catch (error) {
      throw new LicenseApiError(
        error instanceof Error ? error.message : String(error),
        'network',
        0
      )
    }
    let payload: unknown = null
    try {
      payload = await response.json()
    } catch {
      payload = null
    }
    if (!response.ok) {
      const message =
        isRecord(payload) && typeof payload.error === 'string'
          ? payload.error
          : `HTTP ${response.status}`
      const code =
        isRecord(payload) && typeof payload.code === 'string' ? payload.code : 'http_error'
      throw new LicenseApiError(message, code, response.status)
    }
    return payload as T
  }
}
