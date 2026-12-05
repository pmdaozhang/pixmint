import { generateKeyPairSync, sign } from 'node:crypto'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { LicenseService } from '../src/main/license/service'
import { LicenseStore, PLAIN_CIPHER } from '../src/main/license/store'

const NOW = 1_800_000_000_000

/** 用全局 dev 公钥签发一份合法授权 token（与 e2e 服务端同一套格式）。 */
const { publicKey: TEST_PUBLIC_KEY, privateKey: TEST_PRIVATE_KEY } = generateKeyPairSync('ed25519')
process.env.PIXMINT_LICENSE_PUBLIC_KEY = TEST_PUBLIC_KEY.export({ type: 'spki', format: 'pem' }).toString()
function makeSignedToken(): string {
  const payload = {
    v: 1,
    kid: 'dev',
    plan: 'pro',
    lic: 'lic_1',
    dev: 'device-a',
    iat: NOW,
    exp: null,
    upd: null,
    feat: ['pro']
  }
  const part = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url')
  const signature = sign(null, Buffer.from(part, 'utf8'), TEST_PRIVATE_KEY).toString('base64url')
  return `${part}.${signature}`
}

function createService(devPro: boolean, fetchImpl = (): never => {
  throw new Error('开发版会员预览不应请求授权服务')
}): LicenseService {
  const dir = mkdtempSync(join(tmpdir(), 'pixmint-license-'))
  return new LicenseService({
    store: new LicenseStore(join(dir, 'license.json'), PLAIN_CIPHER),
    deviceId: () => 'device-a',
    fetchImpl: fetchImpl as never,
    now: () => NOW,
    devPro
  })
}

describe('LicenseService 开发版会员预览', () => {
  it('devPro 开启时返回终身会员状态，且不读本地授权', () => {
    const status = createService(true).status()
    expect(status.pro).toBe(true)
    expect(status.plan).toBe('pro')
    expect(status.expiresAt).toBeNull()
    expect(status.code).toBe('PM261112-DEV1')
    expect(status.devicesUsed).toBe(1)
    expect(status.devicesMax).toBe(3)
  })

  it('devPro 开启时 isPro 为 true', () => {
    expect(createService(true).isPro()).toBe(true)
  })

  it('devPro 开启时续签不发网络请求', async () => {
    const status = await createService(true).refresh()
    expect(status.pro).toBe(true)
    expect(status.code).toBe('PM261112-DEV1')
  })

  it('devPro 开启时设备列表返回本地预览设备，不发网络请求', async () => {
    const devices = await createService(true).devices()
    expect(devices).toHaveLength(2)
    expect(devices[0]).toMatchObject({
      deviceHash: '0'.repeat(64),
      current: true
    })
    expect(devices[1]).toMatchObject({
      deviceHash: '1'.repeat(64),
      current: false
    })
  })

  it('devPro 传函数时每次调用重新判断（设置页即时切换）', () => {
    const dir = mkdtempSync(join(tmpdir(), 'pixmint-license-'))
    let pro = false
    const service = new LicenseService({
      store: new LicenseStore(join(dir, 'license.json'), PLAIN_CIPHER),
      deviceId: () => 'device-a',
      fetchImpl: (() => {
        throw new Error('不应请求授权服务')
      }) as never,
      now: () => NOW,
      devPro: () => pro,
      identityActive: () => true
    })
    expect(service.status().pro).toBe(false)
    pro = true
    expect(service.status().pro).toBe(true)
    expect(service.status().code).toBe('PM261112-DEV1')
    pro = false
    expect(service.status().pro).toBe(false)
  })

  it('测试身份开关优先级最高：选免费时付费授权也不生效，切回会员立即生效', () => {
    const dir = mkdtempSync(join(tmpdir(), 'pixmint-license-'))
    const store = new LicenseStore(join(dir, 'license.json'), PLAIN_CIPHER)
    const token = makeSignedToken()
    let pro = false
    const service = new LicenseService({
      store,
      deviceId: () => 'device-a',
      fetchImpl: (() => {
        throw new Error('不应请求授权服务')
      }) as never,
      now: () => NOW,
      devPro: () => pro,
      // 开关在 NOW-1000 时切到免费：之后拿到的授权都屏蔽，之前的照常生效
      devFree: (acquiredAt) => !pro && acquiredAt > NOW - 1000,
      identityActive: () => true
    })
    expect(service.status().pro).toBe(false)
    // 开关之前就有的授权照常生效；之后写入（付费后）的授权按免费显示
    store.save({ code: 'PM261101-ABCDEF', token, lastRefreshAt: NOW - 5000 })
    expect(service.status().pro).toBe(true)
    store.save({ code: 'PM261204-NEW001', token, lastRefreshAt: NOW })
    expect(service.status().pro).toBe(false)
    expect(service.status().pro).toBe(false)
    expect(service.status().code).toBeNull()
    // 切回会员：刚付费的授权立即生效
    pro = true
    expect(service.status().pro).toBe(true)
    expect(service.isPro()).toBe(true)
    expect(service.status().code).toBe('PM261112-DEV1')
  })

  it('devPro 关闭且无授权时仍是免费用户', () => {
    const status = createService(false).status()
    expect(status.pro).toBe(false)
    expect(status.plan).toBeNull()
  })

  it('正式版（identityActive=false）完全忽略测试身份开关', () => {
    const dir = mkdtempSync(join(tmpdir(), 'pixmint-license-'))
    const store = new LicenseStore(join(dir, 'license.json'), PLAIN_CIPHER)
    const service = new LicenseService({
      store,
      deviceId: () => 'device-a',
      fetchImpl: (() => {
        throw new Error('不应请求授权服务')
      }) as never,
      now: () => NOW,
      devPro: () => false,
      devFree: () => true,
      identityActive: () => false
    })
    store.save({ token: makeSignedToken(), code: 'PM261204-REAL01', lastRefreshAt: NOW })
    expect(service.status().pro).toBe(true)
    expect(service.status().code).toBe('PM261204-REAL01')
  })

  it('人工收款订单确认后：保存授权并立即通知窗口刷新', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'pixmint-license-'))
    const store = new LicenseStore(join(dir, 'license.json'), PLAIN_CIPHER)
    let changes = 0
    const token = makeSignedToken()
    const service = new LicenseService({
      store,
      deviceId: () => 'device-a',
      fetchImpl: (async () =>
        new Response(JSON.stringify({ status: 'paid', token, code: 'PM261205-ORDER1' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        })) as never,
      now: () => NOW,
      onChange: () => {
        changes += 1
      }
    })
    await service.manualOrderStatus('PM261205-ORDER1', 'order-token')
    expect(store.get().token).toBe(token)
    expect(changes).toBe(1)
    expect(service.status().pro).toBe(true)
    changes = 0

    await service.manualOrderStatus('PM261205-ORDER1', 'order-token')
    expect(changes).toBe(1)
  })
})
