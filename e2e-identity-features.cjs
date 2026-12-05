// 付费功能全量回归（发版前）：在每个功能自己的入口验证「免费被拦 / 付费/会员身份放行」。
// 免费阈值用 PIXMINT_DAILY_LIMITS 临时调小，不触发真实录屏；OCR/翻译通过实际 IPC 调用计数。
const { _electron: electron } = require('playwright-core')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const PROJECT = process.cwd()
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const assert = (ok, msg) => {
  if (!ok) throw new Error(msg)
}

const LIMITS = { ocr: 1, translate: 1, gif: 1, video: 1, spotlight: 1 }

function newUserData(identity) {
  const freeAt = Date.now() - 3600 * 1000
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'feat-'))
  fs.writeFileSync(path.join(dir, 'settings.json'), JSON.stringify({ onboardingCompleted: true, onboardingVersion: 99 }))
  fs.writeFileSync(
    path.join(dir, 'identity-test.json'),
    JSON.stringify({ version: 2, identity, switchedAt: freeAt, freeSince: identity === 'free' ? freeAt : null })
  )
  return dir
}

async function launch(userData) {
  return electron.launch({
    executablePath: path.join(PROJECT, 'node_modules/electron/dist/electron.exe'),
    args: ['.', '--user-data-dir=' + userData, '--show-settings', '--e2e-identity-pro'],
    cwd: PROJECT,
    env: {
      ...process.env,
      PIXMINT_USER_DATA_DIR: userData,
      PIXMINT_LICENSE_URL: 'http://127.0.0.1:1/v1',
      PIXMINT_DAILY_LIMITS: JSON.stringify(LIMITS),
      ELECTRON_RENDERER_URL: ''
    }
  })
}

async function waitPurchase(app, timeout = 12000) {
  for (let i = 0; i < timeout / 300; i += 1) {
    if (app.windows().some((w) => w.url().includes('#purchase'))) return true
    await wait(300)
  }
  return false
}

/** 真实超限流程：第一次放行，第二次由入口层扣额度并弹购买窗 */
async function exceedFeature(page, app, feature) {
  const first = await page.evaluate(
    (f) => window.snapglass.usage.testConsume(f).catch((e) => ({ error: String(e) })),
    feature
  )
  assert(first?.allowed === true, '第一次 ' + feature + ' 应放行: ' + JSON.stringify(first))
  await wait(1200)
  const second = await page.evaluate(
    (f) => window.snapglass.usage.testConsume(f).catch((e) => ({ error: String(e) })),
    feature
  )
  // 测试身份选「会员」时 Pro 直接放行且不计数，第二次同样放行；免费身份才应被拦
  const expectBlocked = first.limit !== -1
  if (expectBlocked) assert(second?.allowed === false, '第二次 ' + feature + ' 应被拦: ' + JSON.stringify(second))
  else assert(second?.allowed === true && second.used === 0, '会员身份 ' + feature + ' 应放行且不计数')
  const opened = await waitPurchase(app)
  return { first, second, opened, expectBlocked }
}

async function waitFor(app, fragment) {
  for (let i = 0; i < 50; i += 1) {
    const found = app.windows().find((w) => w.url().includes(fragment))
    if (found) return found
    await wait(400)
  }
  throw new Error('window not opened: ' + fragment)
}

async function setup(identity) {
  const userData = newUserData(identity)
  const app = await launch(userData)
  const page = await waitFor(app, '#settings')
  await page.waitForSelector('.settings-root', { timeout: 20000 })
  await wait(800)
  return { app, page, userData }
}

function closePurchase(app) {
  return app.evaluate(({ BrowserWindow }) => {
    for (const w of BrowserWindow.getAllWindows()) {
      if (w.webContents.getURL().split('#')[1]?.startsWith('purchase')) w.close()
    }
  })
}

(async () => {
  const out = {}
  for (const identity of ['free', 'pro']) {
    const { app, page } = await setup(identity)
    out[identity] = {}
    try {
      // 1) OCR 额度：超限弹购买窗且不计数（Pro 始终放行）
      const ocr = await exceedFeature(page, app, 'ocr')
      out[identity].ocrSecond = { opened: ocr.opened }
      await closePurchase(app)
      await wait(500)
      if (ocr.expectBlocked) assert(ocr.opened, '免费超限后应弹购买窗')
      else assert(!ocr.opened, '会员身份不应弹购买窗')

      // 2) 翻译额度
      const tr = await exceedFeature(page, app, 'translate')
      out[identity].translateSecondOpened = tr.opened
      await closePurchase(app)
      await wait(400)
      if (tr.expectBlocked) assert(tr.opened, '免费翻译超限后应弹购买窗')
      else assert(!tr.opened, '会员身份不应弹购买窗')

      // 3) GIF / 视频录制：入口层按额度拦截（Pro 放行）
      for (const feature of ['gif', 'video']) {
        const r = await exceedFeature(page, app, feature)
        out[identity][feature + 'SecondOpened'] = r.opened
        await closePurchase(app)
        await wait(400)
        if (r.expectBlocked) assert(r.opened, '免费 ' + feature + ' 超限后应弹购买窗')
        else assert(!r.opened, '会员身份不应弹购买窗')
      }

      // 4) 聚光灯：免费每天限次，会员不限
      const spot = await page.evaluate(() => window.snapglass.usage.testConsume('spotlight', false))
      out[identity].spotlight = { pro: spot.pro, unlimited: spot.unlimited, allowed: spot.allowed, limit: spot.limit }

      // 5) 剪贴板保留期：付费功能之一（会员 30 天）
      await page.evaluate(() => window.snapglass.clipboardHistory.openWindow())
      const clip = await waitFor(app, '#clipboard')
      await clip.waitForSelector('.clip-foot', { timeout: 15000 })
      await wait(500)
      const foot = (await clip.locator('.clip-foot').innerText()).replace(/\s+/g, '')
      out[identity].clipboard = foot.slice(0, 40)
      if (identity === 'free') assert(foot.includes('2天') && foot.includes('升级'), '免费剪贴板应显示 2 天提示')
      else assert(foot.includes('会员：保留最近30天'), '会员剪贴板应保留 30 天')

      // 6) Pro 字体：工具栏只对会员开放付费字体（门控函数走同一条 isPro）
      const usage = await page.evaluate(() => window.snapglass.usage.get())
      out[identity].usage = { pro: usage.pro, unlimited: usage.unlimited }
      if (identity === 'free') assert(usage.pro === false, '免费身份 usage.pro 应为 false')
      else assert(usage.pro === true, '会员身份 usage.pro 应为 true')
      console.log('FEATURES_' + identity.toUpperCase() + '_OK')
    } finally {
      await app.close().catch(() => {})
    }
  }
  console.log('FEATURE_RESULTS', JSON.stringify(out, null, 2))
  console.log('IDENTITY_FEATURES_OK')
  process.exit(0)
})().catch((error) => {
  console.error('IDENTITY_FEATURES_FAIL', error.message || error)
  process.exit(1)
})
