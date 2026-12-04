// 真实用户资料验收：免费身份下剪贴板历史底部的「升级」是可点按钮，
// 点击后打开会员升级（购买）页；文案保持原样“仅保存近 2 天的记录，升级延长至一个月”。
// 运行前先退出所有开发版实例。
const fs = require('node:fs')
const path = require('node:path')
const { _electron: electron } = require('playwright-core')
const PROJECT = process.cwd()
const REAL_PROFILE = path.join(process.env.APPDATA, 'snapglass')
const IDENTITY_FILE = path.join(REAL_PROFILE, 'identity-test.json')
// 模拟“在很久以前就手动切到了免费”：之后拿到（含付费）的授权都应按免费显示
const SWITCHED_AT = Date.now() - 7 * 24 * 3600 * 1000
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const flat = (t) => t.replace(/\s+/g, '')
const assert = (ok, msg) => {
  if (!ok) throw new Error(msg)
}

async function waitFor(app, fragment) {
  for (let i = 0; i < 60; i += 1) {
    const found = app.windows().find((w) => w.url().includes(fragment))
    if (found) return found
    await wait(500)
  }
  throw new Error('window not opened: ' + fragment)
}

;(async () => {
  const out = {}
  fs.writeFileSync(IDENTITY_FILE, JSON.stringify({ version: 2, identity: 'free', switchedAt: SWITCHED_AT, freeSince: SWITCHED_AT }))
  const app = await electron.launch({
    executablePath: path.join(PROJECT, 'node_modules/electron/dist/electron.exe'),
    args: ['.', '--user-data-dir=' + REAL_PROFILE, '--show-settings'],
    cwd: PROJECT,
    env: { ...process.env, ELECTRON_RENDERER_URL: '' }
  })
  try {
    const settings = await waitFor(app, '#settings')
    await settings.waitForSelector('.settings-root', { timeout: 20000 })
    await wait(1500)
    // 和用户一样从托盘「剪贴板历史」入口打开（同一个回调）
    await settings.evaluate(() => window.snapglass.clipboardHistory.openWindow())
    const clip = await waitFor(app, '#clipboard')
    await clip.waitForSelector('.clip-foot', { timeout: 15000 })
    await wait(800)

    const foot = flat(await clip.locator('.clip-retention').innerText())
    out.footText = foot
    assert(foot === '仅保存近2天的记录，升级延长至一个月', 'retention text changed: ' + foot)

    const btn = clip.locator('button.clip-upgrade')
    assert((await btn.count()) === 1, 'upgrade button missing')
    out.buttonText = await btn.innerText()
    assert(out.buttonText === '升级', 'button text should be 升级: ' + out.buttonText)
    assert(await btn.isVisible(), 'upgrade button not visible')
    const box = await btn.boundingBox()
    out.buttonBox = box
    assert(box && box.height >= 12, 'upgrade button should be clickable (has size): ' + JSON.stringify(box))

    // 鼠标真正点击（不是脚本直接调用）
    await btn.click()
    const purchase = await waitFor(app, '#purchase')
    await purchase.waitForSelector('.pc-root, .pc-body', { timeout: 15000 })
    await wait(1500)
    const page = flat(await purchase.locator('body').innerText())
    out.purchase = page.slice(0, 120)
    assert(!/您已是终身会员/.test(page), 'free identity must not open member page: ' + out.purchase)
    assert(/免费额度/.test(page), 'should open free purchase page: ' + out.purchase)

    // 链接文案断言时用 innerText 取两段，确认“，”没有被吞掉
    out.clipVisible = await clip.isVisible().catch(() => false)
  } finally {
    await app.close().catch(() => {})
    fs.rmSync(IDENTITY_FILE, { force: true })
  }
  console.log('REAL_CLIPBOARD_RESULTS', JSON.stringify(out, null, 2))
  console.log('REAL_CLIPBOARD_OK')
  process.exit(0)
})().catch((error) => {
  console.error('REAL_CLIPBOARD_FAIL', error.message || error)
  try {
    fs.rmSync(IDENTITY_FILE, { force: true })
  } catch {}
  process.exit(1)
})
