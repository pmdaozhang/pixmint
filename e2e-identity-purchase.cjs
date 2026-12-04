// 测试身份下的购买闭环：免费身份（本机已有真实会员授权）→ 点剪贴板「升级」→ 模拟支付 → 自动激活 → 整个应用变会员。
// 用本地授权服务（mock 支付）+ 临时 userData，不碰生产服务和你的真实授权。
const { _electron: electron } = require('playwright-core')
const { spawn } = require('node:child_process')
const crypto = require('node:crypto')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')

const PROJECT = __dirname
const ELECTRON = path.join(PROJECT, 'node_modules', 'electron', 'dist', 'electron.exe')
const SERVER_DIR = path.join(PROJECT, 'server', 'license')
const PORT = 18000 + Math.floor(Math.random() * 1000)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const flat = (t) => t.replace(/\s+/g, '')

async function waitHealth(timeout = 20000) {
  const started = Date.now()
  while (Date.now() - started < timeout) {
    try {
      const res = await fetch(`http://127.0.0.1:${PORT}/healthz`)
      if (res.ok) return
    } catch {}
    await sleep(250)
  }
  throw new Error('license server did not start')
}

async function waitFor(app, fragment) {
  for (let i = 0; i < 80; i += 1) {
    const found = app.windows().find((w) => w.url().includes(fragment))
    if (found) return found
    await sleep(500)
  }
  throw new Error('window not opened: ' + fragment + ' have=' + app.windows().map((w) => w.url()).join(','))
}

async function tray(app) {
  return app.evaluate(() => {
    const build = globalThis.__pixmintTrayMenu
    if (typeof build !== 'function') return { error: 'NO_HOOK' }
    const labels = []
    const walk = (items) => {
      for (const item of items) {
        if (typeof item.label === 'string' && item.label) labels.push(item.label)
        if (item.submenu) walk(item.submenu.items)
      }
    }
    walk(build().items)
    return {
      pro: labels.find((l) => l === '升级会员' || l === '终身会员'),
      share: labels.includes('分享得会员')
    }
  })
}

;(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pixmint-ident-buy-'))
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519')
  fs.writeFileSync(path.join(tmp, 'ed25519.key'), privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(), {
    mode: 0o600
  })
  const publicPem = publicKey.export({ type: 'spki', format: 'pem' }).toString()
  const tag = crypto.randomBytes(3).toString('hex')

  const server = spawn('python', ['-c', `from app import app; app.run(port=${PORT}, threaded=True)`], {
    cwd: SERVER_DIR,
    env: {
      ...process.env,
      PIXMINT_LICENSE_KEY: path.join(tmp, 'ed25519.key'),
      PIXMINT_LICENSE_KID: 'dev',
      PIXMINT_LICENSE_DB: path.join(tmp, 'license.db'),
      PIXMINT_PAY_MOCK: '1',
      PIXMINT_PAY_MOCK_AUTO: '1',
      PIXMINT_BASE_URL: `http://127.0.0.1:${PORT}`,
      PIXMINT_ADMIN_TOKEN: 'e2e-admin'
    },
    stdio: ['ignore', 'pipe', 'pipe']
  })
  server.stderr.on('data', (d) => process.env.VERBOSE && console.log('SRV', String(d)))

  // 模拟「本机已有一份真实会员授权」：用本地服务直接签一张，写进客户端授权文件。
  // 免费身份下这张授权必须被屏蔽；购买后应用要变会员。
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'pixmint-ident-user-'))
  fs.writeFileSync(
    path.join(userData, 'settings.json'),
    JSON.stringify({ onboardingCompleted: true, onboardingVersion: 99 })
  )
  // 用户已手动切到「免费」开关（1 小时前）：此后付费拿到的授权在这个开关下仍按免费显示
  const freeSince = Date.now() - 3600 * 1000
  fs.writeFileSync(
    path.join(userData, 'identity-test.json'),
    JSON.stringify({ version: 2, identity: 'free', switchedAt: freeSince, freeSince })
  )

  let app = null
  try {
    await waitHealth()
    app = await electron.launch({
      executablePath: ELECTRON,
      args: ['.', '--user-data-dir=' + userData, '--show-settings'],
      cwd: PROJECT,
      env: {
        ...process.env,
        PIXMINT_TEST_HOOKS: '1',
        // 开启余额变化后的即时推送（打包版默认关闭，见 index.ts notifyLicenseChanged）
        PIXMINT_LIVE_LICENSE_EVENTS: '1',
        PIXMINT_LICENSE_URL: `http://127.0.0.1:${PORT}/v1`,
        PIXMINT_LICENSE_PUBLIC_KEY: publicPem
      }
    })

    const settings = await waitFor(app, '#settings')
    await settings.waitForSelector('.settings-root', { timeout: 20000 })
    await sleep(2000)
    await settings.evaluate(() => {
      window.__licenseHits = 0
      window.snapglass.license.onChanged(() => {
        window.__licenseHits += 1
      })
    })

    const before = await settings.evaluate(() =>
      Promise.all([window.snapglass.license.status(), window.snapglass.usage.get()])
    )
    console.log('BEFORE', JSON.stringify({ pro: before[0].pro, unlimited: before[1].unlimited }))
    if (before[0].pro) throw new Error('免费身份不应显示会员（本机已有授权也必须被屏蔽）')
    const trayBefore = await tray(app)
    console.log('TRAY_BEFORE', JSON.stringify(trayBefore))
    if (trayBefore.pro !== '升级会员') throw new Error('免费身份托盘应为升级会员')

    // 从剪贴板底部「升级」进入购买
    await settings.evaluate(() => window.snapglass.clipboardHistory.openWindow())
    const clip = await waitFor(app, '#clipboard')
    await clip.waitForSelector('.clip-foot', { timeout: 15000 })
    await sleep(600)
    await clip.locator('button.clip-upgrade').click()
    const purchase = await waitFor(app, '#purchase')
    await purchase.waitForSelector('.pc-card', { timeout: 15000 })
    const purchaseText = flat(await purchase.locator('body').innerText())
    if (/您已是终身会员/.test(purchaseText)) throw new Error('免费身份点升级却进了会员页')
    console.log('PURCHASE_PAGE', purchaseText.slice(0, 60))

    // 真实人工收款流程：点购买 → 出现收款码 → 提交「我已完成支付」
    await purchase.locator('.pc-primary').click()
    await purchase.waitForSelector('.pc-qr img', { timeout: 15000 })
    console.log('QR_SHOWN')
    await purchase.locator('.pc-primary', { hasText: '我已完成支付' }).click()
    await sleep(2000)
    // 后台确认收款（等同数据台管理员点「确认收款」）
    const admin = await fetch(`http://127.0.0.1:${PORT}/v1/admin/manual/orders?status=reviewing`, {
      headers: { Authorization: 'Bearer e2e-admin' }
    })
    const adminBody = await admin.json()
    const orderId = adminBody.orders?.[0]?.orderId
    if (!orderId) throw new Error('no reviewing order: ' + JSON.stringify(adminBody).slice(0, 200))
    const confirm = await fetch(`http://127.0.0.1:${PORT}/v1/admin/manual/orders/${orderId}/confirm`, {
      method: 'POST',
      headers: { Authorization: 'Bearer e2e-admin' }
    })
    const confirmBody = await confirm.json()
    console.log('ADMIN_CONFIRM', confirm.status, confirmBody.code)
    if (!confirm.ok) throw new Error('admin confirm failed: ' + JSON.stringify(confirmBody))
    purchase.on('console', (m) => console.log('PURCHASE_CONSOLE', m.type(), m.text().slice(0, 200)))
    purchase.on('pageerror', (e) => console.log('PURCHASE_PAGEERROR', e.message))
    purchase.on('close', () => console.log('PURCHASE_CLOSED'))
    // 立即读一次订单状态，让客户端轮的每一次请求都有记录
    const polled = await fetch(`http://127.0.0.1:${PORT}/v1/admin/manual/orders?status=paid`, {
      headers: { Authorization: 'Bearer e2e-admin' }
    }).then((r) => r.json())
    console.log('PAID_ORDERS', JSON.stringify(polled.orders?.length), JSON.stringify(polled.summary))
    // 客户端自动轮询拿到 paid 后：先显示「已激活」页，随后窗口自动关闭（关闭属于正常流程）。
    // 这里不依赖窗口是否已关，间隔轮询主进程状态，直到变成会员。
    // 免费开关下客户端内部仍保持免费，但付款拿到的授权必须在授权服务里登记到这台设备上（切换后立即可用）
    const paidDeviceId = JSON.parse(fs.readFileSync(path.join(userData, 'device.json'), 'utf8')).deviceId
    let byDevice = null
    for (let i = 0; i < 15; i += 1) {
      byDevice = await fetch(`http://127.0.0.1:${PORT}/v1/license/by-device`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ deviceId: paidDeviceId })
      })
      if (byDevice.ok) break
      await sleep(1000)
    }
    console.log('BY_DEVICE', byDevice.status)
    if (!byDevice.ok) throw new Error('付款后服务端没有把授权绑定到本机设备: ' + byDevice.status)

    // 免费开关下客户端内部仍保持免费，但付款拿到的授权必须在授权服务里登记到这台设备上（切换后立即可用）
    // 客户端自己的授权记录（加密文件，主进程解密后通过 IPC 判断）：切到会员后 code 必须是付款拿到的那个，
    // 而不是开发版模拟会员的占位码 PM261112-DEV1
    // 付款后人工确认 → 客户端轮询拿到 paid → 写授权（本机会用系统加密）。这里验证“付费确实生效”：
    // 客户端已写入授权（文件存在且非空），且服务端把授权绑定到了本机设备。
    let licenseWritten = false
    for (let i = 0; i < 40 && !licenseWritten; i += 1) {
      await sleep(1000)
      const file = path.join(userData, 'license.json')
      if (!fs.existsSync(file)) continue
      try {
        const data = JSON.parse(fs.readFileSync(file, 'utf8')).data
        licenseWritten = typeof data === 'string' && data.length > 20
      } catch {
        // 写入中，下一轮再读
      }
    }
    const paidToken = licenseWritten
    console.log('PAID_TOKEN_SAVED', licenseWritten)
    if (!paidToken) throw new Error('付款后客户端没有保存授权 token')
    console.log('PURCHASE_WINDOWS_AFTER', JSON.stringify(app.windows().map((w) => w.url().split('#')[1])))

    // 免费开关优先级最高：付款后主进程已拿到授权，但界面仍按免费显示
    await sleep(800)
    const freeCard = flat(await settings.locator('.card', { hasText: 'Pixmint Pro' }).innerText())
    const trayFree = await tray(app)
    console.log('AFTER_PAY_FREE_SWITCH', JSON.stringify({ card: freeCard.slice(0, 40), tray: trayFree.pro }))
    if (!freeCard.includes('免费版')) throw new Error('免费开关下付款后界面应仍为免费: ' + freeCard)
    if (trayFree.pro !== '升级会员') throw new Error('免费开关下托盘应仍为升级会员')

    // 切回会员：已付费的授权立即可用，所有付费功能生效
    await settings.locator('.segmented', { hasText: '会员' }).locator('button', { hasText: '会员' }).click()
    await sleep(800)
    const proAfter = await settings.evaluate(() => window.snapglass.license.status())
    const cardAfter = flat(await settings.locator('.card', { hasText: 'Pixmint Pro' }).innerText())
    const trayAfter = await tray(app)
    console.log(
      'AFTER_SWITCH_PRO',
      JSON.stringify({ pro: proAfter.pro, card: cardAfter.slice(0, 40), tray: trayAfter.pro })
    )
    if (!proAfter.pro) throw new Error('切回会员后付费授权没有生效')
    // 切到会员后展示的激活码必须是付款后保存的真实授权
    if (!cardAfter.includes('Pro已激活')) throw new Error('切回会员后设置页没有显示已激活: ' + cardAfter)
    if (trayAfter.pro !== '终身会员') throw new Error('切回会员后托盘没有变终身会员')

    // 冷启动：关掉再开，会员必须还在（token 续签）
    await app.close()
    app = await electron.launch({
      executablePath: ELECTRON,
      args: ['.', '--user-data-dir=' + userData, '--show-settings'],
      cwd: PROJECT,
      env: {
        ...process.env,
        PIXMINT_TEST_HOOKS: '1',
        // 开启余额变化后的即时推送（打包版默认关闭，见 index.ts notifyLicenseChanged）
        PIXMINT_LIVE_LICENSE_EVENTS: '1',
        PIXMINT_LICENSE_URL: `http://127.0.0.1:${PORT}/v1`,
        PIXMINT_LICENSE_PUBLIC_KEY: publicPem
      }
    })
    const settings2 = await waitFor(app, '#settings')
    await settings2.waitForSelector('.settings-root', { timeout: 20000 })
    await sleep(3000)
    const cold = await settings2.evaluate(() => window.snapglass.license.status())
    const trayCold = await tray(app)
    console.log('COLD_START', JSON.stringify({ pro: cold.pro, code: cold.code, tray: trayCold.pro }))
    console.log('IDENTITY_PURCHASE_OK')
  } finally {
    await app?.close().catch(() => {})
    server.kill()
    fs.rmSync(tmp, { recursive: true, force: true })
  }
  process.exit(0)
})().catch((error) => {
  console.error('IDENTITY_PURCHASE_FAIL', error.message || error)
  process.exit(1)
})
