import { z } from 'zod'
import type { PaymentProvider } from '../../shared/license'
import type { IpcContext } from './types'
import { handle, on } from './validate'

const codeSchema = z.string().trim().min(4).max(4096)
const deviceHashSchema = z.string().regex(/^[0-9a-f]{64}$/)
const planSchema = z.enum(['monthly', 'yearly', 'lifetime'])
const providerSchema = z.enum(['alipay', 'wechat'])

/** 授权、购买订单与邀请试用。 */
export function registerLicenseIpc(ctx: IpcContext): void {
  const license = ctx.licenseService

  handle('license:status', z.tuple([]), () => license.status())
  // 开发版「测试身份」：不限制 / 免费 / 会员。打包版 enabled=false，set 不会生效。
  handle('license:test-identity-get', z.tuple([]), () => {
    const identity = ctx.identityTest()
    return { enabled: identity.enabled, value: identity.get() }
  })
  handle('license:test-identity-set', z.tuple([z.enum(['free', 'pro'])]), (_event, [value]) => {
    const identity = ctx.identityTest()
    return { enabled: identity.enabled, value: identity.set(value) }
  })
  handle('license:activate', z.tuple([codeSchema]), (_event, [code]) => license.activate(code))
  handle('license:restore', z.tuple([]), () => license.restoreByDevice())
  handle('license:refresh', z.tuple([]), () => license.refresh())
  handle('license:devices', z.tuple([]), () => license.devices())
  handle('license:unbind', z.tuple([deviceHashSchema]), (_event, [deviceHash]) =>
    license.unbind(deviceHash)
  )
  handle('license:trial', z.tuple([z.string().trim().min(4).max(32)]), (_event, [code]) =>
    license.trial(code)
  )

  handle(
    'purchase:create-order',
    z.tuple([planSchema, providerSchema]),
    (_event, [plan, provider]) => license.createOrder(plan, provider as PaymentProvider)
  )
  handle(
    'purchase:create-manual-order',
    z.tuple([planSchema, providerSchema]),
    (_event, [plan, provider]) =>
      license.createManualOrder(plan, provider as PaymentProvider)
  )
  handle(
    'purchase:submit-manual-order',
    z.tuple([z.string().min(1).max(120), z.string().min(1).max(200)]),
    (_event, [orderId, orderToken]) => license.submitManualOrder(orderId, orderToken)
  )
  handle(
    'purchase:manual-order-status',
    z.tuple([z.string().min(1).max(120), z.string().min(1).max(200)]),
    (_event, [orderId, orderToken]) => license.manualOrderStatus(orderId, orderToken)
  )
  handle('purchase:referral-quote', z.tuple([]), () => license.referralQuote())
  handle('purchase:claim-share-reward', z.tuple([]), () => license.claimShareReward())
  handle(
    'purchase:order-status',
    z.tuple([z.string().min(1).max(120), z.string().min(1).max(200)]),
    (_event, [orderId, orderToken]) => license.orderStatus(orderId, orderToken)
  )
  on(
    'purchase:open',
    z.tuple([z.enum(['ocr', 'translate', 'gif', 'video', 'spotlight']).optional()]),
    (_event, [feature]) => ctx.openPurchaseWindow(feature)
  )
}
