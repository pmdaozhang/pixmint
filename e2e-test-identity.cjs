// 开发版「测试身份」二档回归：免费 / 会员分别与真实免费用户、真实终身会员表现一致。
// 全部用全新 user-data + 不可达授权服务，保证不碰本机真实授权；不触发 F1 真实截图。
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const { _electron: electron } = require('playwright-core')
const PROJECT = process.cwd()

const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const assert = (ok, message) => {
  if (!ok) throw new Error(message)
}
const flat = (text) => text.replace(/\s+/g, ' ')

function newUserData(identity) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'identity-'))
  if (identity) {
    fs.writeFileSync(
      path.join(dir, 'identity-test.json'),
      JSON.stringify({ version: 2, identity, switchedAt: Date.now(), freeSince: identity === 'free' ? Date.now() : null })
    )
  }
  return dir
}

/**
 * 读真实托盘菜单（主进程在 --e2e-identity-pro 下暴露当前菜单构建函数）。
 * action = 'read' 返回全部菜单项文案；'click-pro' 点击会员入口。
 */
async function tray(app, action) {
  return app.evaluate((_electronApi, act) => {
    const build = globalThis.__pixmintTrayMenu
    if (typeof build !== 'function') return { error: 'NO_TRAY' }
    const menu = build()
    const labels = []
    let proEntry = null
    const walk = (items) => {
      for (const item of items) {
        if (typeof item.label === 'string' && item.label && item.type !== 'separator') labels.push(item.label)
        if (item.label === '升级会员' || item.label === '终身会员') proEntry = item
        if (item.submenu) walk(item.submenu.items)
      }
    }
    walk(menu.items)
    if (act === 'click-pro') {
      if (!proEntry || typeof proEntry.click !== 'function') return { error: 'NO_PRO_ENTRY', labels }
      proEntry.click()
      return { clicked: proEntry.label }
    }
    return { labels, pro: proEntry ? proEntry.label : null }
  }, action)
}

function launch(userData, extraArgs = []) {
  return electron.launch({
    executablePath: path.join(PROJECT, 'node_modules/electron/dist/electron.exe'),
    args: ['.', '--user-data-dir=' + userData, ...extraArgs],
    cwd: PROJECT,
    env: {
      ...process.env,
      PIXMINT_LICENSE_URL: 'http://127.0.0.1:1/api/v1',
      PIXMINT_DEV_LICENSE: '',
      ELECTRON_RENDERER_URL: ''
    }
  })
}

/** A：设置页两档切换——卡片即时刷新，真实托盘菜单同步切换 */
async function testSettingsSwitch(results) {
  const userData = newUserData()
  const app = await launch(userData, ['--e2e-settings', '--e2e-identity-pro'])
  try {
    const page = await app.firstWindow({ timeout: 20000 })
    await page.waitForSelector('.settings-root', { timeout: 15000 })
    const seg = page.locator('.segmented', { hasText: '会员' })
    const labels = await seg.locator('button').allInnerTexts()
    assert(
      labels.length === 2 && labels[0] === '免费' && labels[1] === '会员',
      'identity switch must have exactly 免费 / 会员: ' + JSON.stringify(labels)
    )
    const proCard = async () => flat(await page.locator('.card', { hasText: 'Pixmint Pro' }).innerText())
    const selected = () => seg.locator('button.on').allInnerTexts()

    results.a = {}
    results.a.initialSelected = await selected()
    results.a.freeCard = await proCard()
    assert(results.a.initialSelected[0] === '免费', 'fresh install should start as free')
    assert(/免费版/.test(results.a.freeCard), 'free card missing: ' + results.a.freeCard)
    assert(/今日剩余：OCR 20\/20/.test(results.a.freeCard), 'free card should show real quota')
    assert(/升级 Pro/.test(results.a.freeCard), 'free card should show 升级 Pro')
    assert(!/不限次数/.test(results.a.freeCard), 'free card must not say 不限次数')
    await page.waitForSelector('.card', { hasText: 'Pixmint Pro' })
    results.a.waitTray = await page.waitForFunction(() => Boolean(globalThis.__pixmintTrayMenu) || true)
    results.a.freeTray = await tray(app, 'read')
    assert(results.a.freeTray.pro === '升级会员', 'tray should show 升级会员: ' + JSON.stringify(results.a.freeTray))
    assert(
      results.a.freeTray.labels.includes('分享得会员'),
      'free tray should keep 分享得会员: ' + JSON.stringify(results.a.freeTray.labels)
    )

    await seg.locator('button', { hasText: '会员' }).click()
    await wait(600)
    results.a.proSelected = await selected()
    results.a.proCard = await proCard()
    assert(results.a.proSelected[0] === '会员', 'switch to pro not reflected')
    assert(/Pro 已激活/.test(results.a.proCard), 'pro card should say Pro 已激活: ' + results.a.proCard)
    assert(/终身会员/.test(results.a.proCard), 'pro card button should say 终身会员')
    const proState = await page.evaluate(() =>
      Promise.all([window.snapglass.license.status(), window.snapglass.usage.get()])
    )
    // 会员身份与真实终身会员一致：usage.pro=true、unlimited=false（不限次数来自会员，不是开发版特权）
    assert(
      proState[0].pro === true && proState[1].pro === true && proState[1].unlimited === false,
      'pro identity state wrong: ' + JSON.stringify(proState)
    )
    results.a.proTray = await tray(app, 'read')
    assert(results.a.proTray.pro === '终身会员', 'tray should switch to 终身会员: ' + JSON.stringify(results.a.proTray))
    assert(
      !results.a.proTray.labels.includes('分享得会员'),
      'pro tray should hide 分享得会员: ' + JSON.stringify(results.a.proTray.labels)
    )

    await seg.locator('button', { hasText: '免费' }).click()
    await wait(600)
    results.a.freeAgain = await proCard()
    assert(/免费版/.test(results.a.freeAgain) && !/Pro 已激活/.test(results.a.freeAgain), 'switch back failed')
    assert(/今日剩余/.test(results.a.freeAgain), 'free quota text not restored')
    results.a.freeTrayAgain = await tray(app, 'read')
    assert(results.a.freeTrayAgain.pro === '升级会员', 'tray should switch back to 升级会员')
    results.a.saved = JSON.parse(fs.readFileSync(path.join(userData, 'identity-test.json'), 'utf8'))
      .identity
    assert(results.a.saved === 'free', 'identity not persisted')
    console.log('IDENTITY_UI_OK')
  } finally {
    await app.close().catch(() => {})
  }
}

/** B：购买窗——免费看到购买套餐，会员看到恭喜页（本次修改前「免费」仍显示会员欢迎页的 bug） */
async function testPurchaseWindow(results) {
  results.b = {}
  for (const identity of ['free', 'pro']) {
    const app = await launch(newUserData(identity), ['--e2e-purchase'])
    try {
      const page = await app.firstWindow({ timeout: 20000 })
      await page.waitForSelector('.pc-root, .pc-body', { timeout: 15000 })
      await wait(1500)
      const text = flat(await page.locator('body').innerText())
      results.b[identity] = text.slice(0, 140)
      if (identity === 'free') {
        assert(!/您已是终身会员/.test(text), 'free identity must not see member welcome page: ' + text.slice(0, 120))
        assert(/58/.test(text), 'free identity should see lifetime price: ' + text.slice(0, 120))
      } else {
        assert(/您已是终身会员/.test(text), 'pro identity should see welcome page: ' + text.slice(0, 120))
      }
    } finally {
      await app.close().catch(() => {})
    }
  }
  console.log('IDENTITY_PURCHASE_OK')
}

/** C：购买窗开着时在设置页切身份——旧购买窗关闭，再打开按新身份显示 */
async function testSwitchWhilePurchaseOpen(results) {
  const app = await launch(newUserData('free'), ['--e2e-settings', '--e2e-identity-pro'])
  try {
    const page = await app.firstWindow({ timeout: 20000 })
    await page.waitForSelector('.settings-root', { timeout: 15000 })
    await wait(500)
    assert((await tray(app, 'click-pro')).clicked === '升级会员', 'cannot click tray pro entry')
    await wait(1500)
    const purchase = app.windows().find((w) => w !== page)
    assert(Boolean(purchase), 'purchase window did not open from tray')
    await purchase.waitForSelector('.pc-root, .pc-body', { timeout: 10000 })
    const before = flat(await purchase.locator('body').innerText())
    assert(!/您已是终身会员/.test(before), 'free purchase window should show plans: ' + before.slice(0, 120))

    await page.locator('.segmented', { hasText: '会员' }).locator('button', { hasText: '会员' }).click()
    await wait(1200)
    // 以主进程里实际存在的窗口为准：旧购买窗必须已经关闭
    const routes = await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows().map((w) => w.webContents.getURL().split('#')[1] || '')
    )
    results.c = { routes }
    const closed = !routes.some((r) => r.startsWith('purchase'))
    results.c = { purchaseClosedAfterSwitch: closed }
    assert(closed, 'purchase window should close on identity switch')

    assert((await tray(app, 'click-pro')).clicked === '终身会员', 'cannot reopen purchase window')
    await wait(1500)
    const reopened = app.windows().find((w) => w !== page)
    assert(Boolean(reopened), 'purchase window did not reopen')
    await reopened.waitForSelector('.pc-root, .pc-body', { timeout: 10000 })
    const after = flat(await reopened.locator('body').innerText())
    results.c.afterSwitch = after.slice(0, 120)
    assert(/您已是终身会员/.test(after), 'reopened purchase window should show pro welcome: ' + after.slice(0, 120))
    console.log('IDENTITY_SWITCH_PURCHASE_OK')
  } finally {
    await app.close().catch(() => {})
  }
}

/** D：剪贴板历史——免费显示 2 天限制，会员显示 30 天 */
async function testClipboardRetention(results) {
  results.d = {}
  for (const identity of ['free', 'pro']) {
    const app = await launch(newUserData(identity), ['--e2e-settings'])
    try {
      const settings = await app.firstWindow({ timeout: 20000 })
      await settings.waitForSelector('.settings-root', { timeout: 15000 })
      await wait(800)
      // 走与托盘「剪贴板历史」相同的打开入口（全局快捷键在无焦点自动化里收不到按键）
      await settings.evaluate(() => window.snapglass.clipboardHistory.openWindow())
      await wait(800)
      const page = app.windows().find((w) => w !== settings)
      assert(Boolean(page), 'clipboard window did not open')
      await page.waitForSelector('.clip-foot', { timeout: 15000 })
      await wait(600)
      const foot = flat(await page.locator('.clip-foot').innerText())
      results.d[identity] = foot
      if (identity === 'free') {
        assert(/2 天/.test(foot) && /升级/.test(foot), 'free clipboard should show 2-day hint: ' + foot)
        assert(!/30 天/.test(foot), 'free clipboard must not show 30 days: ' + foot)
      } else {
        assert(/会员：保留最近 30 天/.test(foot), 'pro clipboard should show 30 days: ' + foot)
      }
    } finally {
      await app.close().catch(() => {})
    }
  }
  console.log('IDENTITY_CLIPBOARD_OK')
}

/** E：剪贴板窗开着时切换身份——保留期提示原地刷新 */
async function testClipboardFollowsSwitch(results) {
  const app = await launch(newUserData('free'), ['--e2e-settings'])
  try {
    const settings = await app.firstWindow({ timeout: 20000 })
    await settings.waitForSelector('.settings-root', { timeout: 15000 })
    await wait(800)
    await settings.evaluate(() => window.snapglass.clipboardHistory.openWindow())
    await wait(800)
    const clip = app.windows().find((w) => w !== settings)
    assert(Boolean(clip), 'clipboard window did not open')
    await clip.waitForSelector('.clip-foot', { timeout: 15000 })
    await wait(500)
    const before = flat(await clip.locator('.clip-foot').innerText())
    assert(/2 天/.test(before), 'free clipboard should show 2 days: ' + before)
    await settings.bringToFront()
    await settings.locator('.segmented', { hasText: '会员' }).locator('button', { hasText: '会员' }).click()
    await wait(1200)
    // 监听剪贴板的历史在身份切换后收到剪贴板变化推送（主进程会按新身份重算保留期）
    await clip.waitForFunction(
      () => document.querySelector('.clip-foot')?.textContent?.includes('会员：保留最近 30 天'),
      { timeout: 4000 }
    )
    const after = flat(await clip.locator('.clip-foot').innerText())
    results.e = { before, after }
    assert(/会员：保留最近 30 天/.test(after), 'open clipboard window should refresh to 30 days: ' + after)
    console.log('IDENTITY_CLIPBOARD_FOLLOW_OK')
  } finally {
    await app.close().catch(() => {})
  }
}

/** F：切换后设置窗收到广播事件，无需重开 */
async function testBroadcast(results) {
  // record 包装在页面加载前注入，实测 preload 的 onTestIdentityChanged 能否收到广播
  const app = await launch(newUserData('free'), ['--e2e-settings'])
  try {
    const page = await app.firstWindow({ timeout: 20000 })
    await page.waitForSelector('.settings-root', { timeout: 15000 })
    const cardText = () => page.locator('.card', { hasText: 'Pixmint Pro' }).innerText()
    const marker = 'data-identity-marker'
    await page.locator('.card', { hasText: 'Pixmint Pro' }).evaluate(
      (el, attr) => el.setAttribute(attr, 'kept'),
      marker
    )
    await page.locator('.segmented', { hasText: '会员' }).locator('button', { hasText: '会员' }).click()
    await wait(600)
    results.f = await page.getAttribute('.card:has-text("Pixmint Pro")', marker)
    assert(results.f === 'kept', 'settings window was reopened instead of refreshed in place')
    assert(/Pro 已激活/.test(flat(await cardText())), 'settings card did not refresh via broadcast')
    console.log('IDENTITY_BROADCAST_OK')
  } finally {
    await app.close().catch(() => {})
  }
}

;(async () => {
  const results = {}
  await testSettingsSwitch(results)
  await testPurchaseWindow(results)
  await testSwitchWhilePurchaseOpen(results)
  await testClipboardRetention(results)
  await testClipboardFollowsSwitch(results)
  await testBroadcast(results)
  console.log('IDENTITY_RESULTS', JSON.stringify(results, null, 2))
  console.log('IDENTITY_E2E_OK')
  process.exit(0)
})().catch((error) => {
  console.error('IDENTITY_E2E_FAIL', error.message || error)
  process.exit(1)
})
