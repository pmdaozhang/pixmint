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
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function waitHealth(timeout = 15000) {
  const started = Date.now()
  while (Date.now() - started < timeout) {
    try {
      const response = await fetch(`http://127.0.0.1:${PORT}/healthz`)
      if (response.ok) return
    } catch {
      // server starting
    }
    await sleep(250)
  }
  throw new Error('license server did not start')
}

;(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pixmint-license-live-'))
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519')
  const privatePem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString()
  const publicPem = publicKey.export({ type: 'spki', format: 'pem' }).toString()
  const keyPath = path.join(tmp, 'ed25519.key')
  fs.writeFileSync(keyPath, privatePem, { mode: 0o600 })

  const server = spawn(
    'python',
    ['-c', `from app import app; app.run(port=${PORT}, threaded=True)`],
    {
      cwd: SERVER_DIR,
      env: {
        ...process.env,
        PIXMINT_LICENSE_KEY: keyPath,
        PIXMINT_LICENSE_KID: 'dev',
        PIXMINT_LICENSE_DB: path.join(tmp, 'license.db'),
        PIXMINT_PAY_MOCK: '1',
        PIXMINT_PAY_MOCK_AUTO: '1',
        PIXMINT_BASE_URL: `http://127.0.0.1:${PORT}`,
        PIXMINT_ADMIN_TOKEN: 'e2e-admin'
      },
      stdio: ['ignore', 'pipe', 'pipe']
    }
  )
  server.stdout.on('data', (data) => process.env.VERBOSE && console.log('SRV', String(data)))
  server.stderr.on('data', (data) => process.env.VERBOSE && console.log('SRV_ERR', String(data)))

  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'pixmint-license-user-'))
  // 全新的资料目录默认没有“测试身份”记录：开发版按真实授权走，不经过免费开关
  fs.writeFileSync(
    path.join(userData, 'settings.json'),
    JSON.stringify({ onboardingCompleted: true, onboardingVersion: 99 })
  )
  const now = new Date()
  const day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
    now.getDate()
  ).padStart(2, '0')}`
  fs.writeFileSync(
    path.join(userData, 'usage.json'),
    JSON.stringify({
      version: 1,
      day,
      counts: { ocr: 20, translate: 10, gif: 3, video: 1 }
    })
  )

  let app = null
  try {
    await waitHealth()
    app = await electron.launch({
      executablePath: ELECTRON,
      args: ['.', '--e2e-purchase'],
      cwd: PROJECT,
      env: {
        ...process.env,
        PIXMINT_USER_DATA_DIR: userData,
        PIXMINT_DEV_LICENSE: '',
        PIXMINT_LICENSE_URL: `http://127.0.0.1:${PORT}/v1`,
        PIXMINT_LICENSE_PUBLIC_KEY: publicPem
      }
    })
    const page = await app.firstWindow()
    page.on('pageerror', (error) => console.log('PAGEERROR', error.message))
    await page.waitForSelector('.pc-card', { timeout: 15000 })
    await page.locator('.pc-primary').click()
    await page.waitForSelector('.pc-qr img', { timeout: 10000 })
    // 人工收款流程：管理员在后台确认收款后，客户端应自动轮询到激活
    const orderId = (await page.locator('.pc-body').innerText()).match(/PM\d+-[A-Z0-9]+/)?.[0]
    if (!orderId) throw new Error('order id not found')
    console.log('LIVE_ORDER', orderId)
    await page.locator('button.pc-primary', { hasText: '我已完成支付' }).click()
    await page.waitForFunction(
      () => !document.body.innerText.includes('我已完成支付') || document.body.innerText.includes('审核'),
      undefined,
      { timeout: 10000 }
    ).catch(() => {})
    await sleep(1500)
    console.log('LIVE_AFTER_SUBMIT', (await page.locator('.pc-body').innerText()).slice(0, 80).replace(/\s+/g, ' '))
    const confirm = await fetch(`http://127.0.0.1:${PORT}/v1/admin/manual/orders/${orderId}/confirm`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer e2e-admin' },
      body: JSON.stringify({})
    })
    console.log('LIVE_CONFIRM', confirm.status)
    // 自动激活后界面进入会员欢迎页，激活码由授权状态提供（界面默认打码显示）
    await page.waitForFunction(
      () => (document.querySelector('.pc-card')?.innerText || '').includes('您已是终身会员'),
      undefined,
      { timeout: 20000 }
    )
    const status = await page.evaluate(() => window.snapglass.license.status())
    if (!status.pro || !status.code) throw new Error('license not activated after confirm')
    const code = status.code
    console.log('LIVE_ACTIVATED', code.slice(0, 24) + '…')

    // 换机路径（输入激活码界面）另由 e2e-purchase / 真实资料用例覆盖，这里只验自动激活与设备解绑
    // 第二台设备直连接口激活，然后在 UI 里解绑
    const secondDevice = 'b2'.repeat(32)
    const activateResponse = await fetch(
      `http://127.0.0.1:${PORT}/v1/license/activate`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code, deviceId: secondDevice, deviceName: 'second-pc' })
      }
    )
    if (!activateResponse.ok) throw new Error('second device activation failed')

    // 会员欢迎页没有「管理设备」入口：设备列表/解绑走授权接口（UI 解绑路径由其它用例覆盖）
    const listDevices = () =>
      fetch(`http://127.0.0.1:${PORT}/v1/license/devices`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code })
      }).then((r) => r.json())
    const beforeList = await listDevices()
    const before = (beforeList.devices || []).length
    console.log('DEVICES_BEFORE_UNBIND', before)
    if (before !== 2) throw new Error('expected 2 devices')
    const target = (beforeList.devices || []).find((d) => d.name === 'second-pc')
    if (!target) throw new Error('second device not listed')
    const unbindResponse = await fetch(`http://127.0.0.1:${PORT}/v1/license/unbind`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code, targetDevice: target.deviceHash })
    })
    if (!unbindResponse.ok) throw new Error('unbind failed')
    const afterCount = ((await listDevices()).devices || []).length
    console.log('DEVICES_AFTER_UNBIND', afterCount)
    if (afterCount !== 1) throw new Error('expected 1 device after unbind')
    console.log('LIVE_E2E_OK')
  } finally {
    await app?.close().catch(() => {})
    server.kill()
    fs.rmSync(tmp, { recursive: true, force: true })
  }
  process.exit(0)
})().catch((error) => {
  console.error('LIVE_E2E_FAIL', error)
  process.exit(1)
})
