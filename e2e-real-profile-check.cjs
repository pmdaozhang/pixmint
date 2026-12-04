// 「免费/会员」身份的最终验收：
// 1) 用真实用户资料（本机 AppData\Roaming\snapglass，含真实终身授权）验证开发版冷启动的托盘菜单；
// 2) 在设置页切换身份，验证应用内状态；
// 3) 实际结束进程再启动，验证冷启动时托盘和身份记录一致（真实用户看到的画面）。
// 运行前必须先退出所有开发版实例（本机用 node scripts/pixmint-dev-status.mjs 检查）。
const fs = require('node:fs')
const path = require('node:path')
const { execFileSync, spawn } = require('node:child_process')
const { _electron: electron } = require('playwright-core')
const PROJECT = process.cwd()
const REAL_PROFILE = path.join(process.env.APPDATA, 'snapglass')
const IDENTITY_FILE = path.join(REAL_PROFILE, 'identity-test.json')
// 模拟“在很久以前就手动切到了免费”：之后拿到（含付费）的授权都应按免费显示
const SWITCHED_AT = Date.now() - 7 * 24 * 3600 * 1000
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
const flat = (t) => t.replace(/\s+/g, ' ')
const assert = (ok, msg) => {
  if (!ok) throw new Error(msg)
}

function launch(userData) {
  return electron.launch({
    executablePath: path.join(PROJECT, 'node_modules/electron/dist/electron.exe'),
    args: ['.', '--user-data-dir=' + userData, '--show-settings'],
    cwd: PROJECT,
    env: { ...process.env, ELECTRON_RENDERER_URL: '', PIXMINT_TEST_HOOKS: '1' }
  })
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
    const pro = labels.find((l) => l === '升级会员' || l === '终身会员')
    return { labels, pro, share: labels.includes('分享得会员') }
  })
}

async function trayLabel(app) {
  return app.evaluate(() => {
    // 应用没有暴露托盘实例；改为从真实托盘菜单回调重建，但那不是系统当前菜单。
    // 所以这里直接读 Electron 托盘对象：main 进程里 Tray 实例没有全局引用，
    // 退而用 getContextMenu 不可达，故使用原生菜单读取：Tray 没暴露，改用菜单回调验证。
    return null
  })
}

async function openSettingsViaSecondInstance(userData) {
  const started = Date.now()
  const child = spawn(
    path.join(PROJECT, 'node_modules/electron/dist/electron.exe'),
    ['.', '--user-data-dir=' + userData],
    { cwd: PROJECT, env: { ...process.env, ELECTRON_RENDERER_URL: '' }, stdio: 'ignore' }
  )
  const exited = new Promise((resolve) => child.on('exit', resolve))
  const ok = await Promise.race([exited.then(() => true), wait(5000).then(() => false)])
  console.log('SECOND_INSTANCE_EXITED_MS', Date.now() - started, ok)
  return ok
}

/** 用 CDP 读 Win32 原生菜单不可行，这里通过主进程注入读取 Tray 的当前菜单不存在。
 *  退路：托盘菜单由 buildTrayMenu 生成，主进程每次右键都会重建；用 uiautomation 从系统托盘弹窗读取太脆。
 *  所以验收分两层：托盘由原生截图验证（由人工/我后续 cua 驱动），应用内状态由这里验证。 */
/** 等真正的设置页窗口（首个窗口常是预热的截图浮层 route=overlay）。 */
async function waitForSettings(app) {
  for (let i = 0; i < 60; i += 1) {
    const found = app.windows().find((w) => w.url().includes('#settings'))
    if (found) return found
    await wait(500)
  }
  throw new Error('settings window not opened: ' + app.windows().map((w) => w.url()).join(','))
}

;(async () => {
  const out = {}
  // 免费开关是最高优先级，且“选过免费”才算：这里写入 freeSince=0，表示用户手动选过免费
  //（之前拿到、之后拿到、付费拿到的授权一律不生效）
  fs.writeFileSync(IDENTITY_FILE, JSON.stringify({ version: 2, identity: 'free', switchedAt: SWITCHED_AT, freeSince: SWITCHED_AT }))
  let app = await launch(REAL_PROFILE)
  try {
    const page = await waitForSettings(app)
    await page.waitForSelector('.settings-root, .onboarding-root, .ob-root', { timeout: 15000 }).catch(async () => {
      console.log('URL', page.url())
      console.log('TEXT', (await page.locator('body').innerText().catch(() => '')).slice(0, 200))
      throw new Error('settings root missing')
    })
    await page.waitForSelector('.segmented', { timeout: 15000 })
    await wait(2500) // 等续签/恢复结束
    const seg = page.locator('.segmented', { hasText: '会员' })
    const sys = await page.evaluate(() =>
      Promise.all([window.snapglass.license.status(), window.snapglass.usage.get()])
    )
    out.initialStatus = { pro: sys[0].pro, unlimited: sys[1].unlimited, code: sys[0].code }
    out.trayFree = await tray(app)
    assert(out.trayFree.pro === '升级会员', 'tray should be 升级会员 in free identity: ' + JSON.stringify(out.trayFree))
    assert(out.trayFree.share === true, 'tray should keep share entry in free: ' + JSON.stringify(out.trayFree))
    assert(sys[0].pro === false, 'fresh profile should start free even with real license: ' + JSON.stringify(out.initialStatus))
    // 免费身份从设置页「升级 Pro」打开购买窗，必须看到购买页而非会员页
    await page.locator('.card', { hasText: 'Pixmint Pro' }).locator('button').click()
    await wait(2000)
    const purchase = app.windows().find((w) => w.url().includes('#purchase'))
    assert(Boolean(purchase), 'purchase window did not open from settings card')
    out.freePurchase = flat(await purchase.locator('body').innerText()).slice(0, 80)
    assert(!/您已是终身会员/.test(out.freePurchase), 'free identity opened member welcome page')
    await app.evaluate(({ BrowserWindow }) => {
      const p = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().includes('#purchase'))
      if (p) p.close()
    })
    await wait(500)

    await seg.locator('button', { hasText: '会员' }).click()
    await wait(600)
    const proCard = flat(await page.locator('.card', { hasText: 'Pixmint Pro' }).innerText())
    out.proCard = proCard
    assert(/Pro 已激活/.test(proCard), 'pro card not showing after switch: ' + proCard)
    out.trayPro = await tray(app)
    assert(out.trayPro.pro === '终身会员', 'tray should be 终身会员 after switch: ' + JSON.stringify(out.trayPro))
    out.saved = JSON.parse(fs.readFileSync(IDENTITY_FILE, 'utf8')).identity
    assert(out.saved === 'pro', 'pro identity not saved')
  } finally {
    await app.close().catch(() => {})
  }

  // 冷启动：身份记录为会员时，应用内必须是会员
  app = await launch(REAL_PROFILE)
  try {
    const page = await waitForSettings(app)
    await page.waitForSelector('.settings-root', { timeout: 15000 }).catch(async () => {
      console.log('URL', page.url())
      console.log('TEXT', (await page.locator('body').innerText().catch(() => '')).slice(0, 200))
      throw new Error('settings root missing')
    })
    await wait(2000)
    const proCard = flat(await page.locator('.card', { hasText: 'Pixmint Pro' }).innerText())
    out.coldStartProCard = proCard
    out.coldStartTray = await tray(app)
    assert(out.coldStartTray.pro === '终身会员', 'cold start tray should be 终身会员: ' + JSON.stringify(out.coldStartTray))
    assert(/Pro 已激活/.test(proCard), 'cold start with pro identity should be pro: ' + proCard)
  } finally {
    await app.close().catch(() => {})
  }

  // 冷启动：身份记录为免费（真实本机有终身授权也必须是免费）
  fs.writeFileSync(IDENTITY_FILE, JSON.stringify({ version: 2, identity: 'free', switchedAt: SWITCHED_AT, freeSince: SWITCHED_AT }))
  app = await launch(REAL_PROFILE)
  try {
    const page = await waitForSettings(app)
    await page.waitForSelector('.settings-root', { timeout: 15000 }).catch(async () => {
      console.log('URL', page.url())
      console.log('TEXT', (await page.locator('body').innerText().catch(() => '')).slice(0, 200))
      throw new Error('settings root missing')
    })
    await wait(2500)
    const proCard = flat(await page.locator('.card', { hasText: 'Pixmint Pro' }).innerText())
    out.coldStartFreeCard = proCard
    assert(/免费版/.test(proCard) && !/Pro 已激活/.test(proCard), 'cold start default should be free: ' + proCard)
    out.coldStartFreeTray = await tray(app)
    assert(
      out.coldStartFreeTray.pro === '升级会员',
      'cold start tray should be 升级会员: ' + JSON.stringify(out.coldStartFreeTray)
    )
  } finally {
    await app.close().catch(() => {})
  }

  // 恢复成未设置：下次启动回到免费
  fs.rmSync(IDENTITY_FILE, { force: true })
  console.log('REAL_PROFILE_RESULTS', JSON.stringify(out, null, 2))
  console.log('REAL_PROFILE_OK')
  process.exit(0)
})().catch((error) => {
  console.error('REAL_PROFILE_FAIL', error.message || error)
  try {
    fs.rmSync(IDENTITY_FILE, { force: true })
  } catch {}
  process.exit(1)
})
