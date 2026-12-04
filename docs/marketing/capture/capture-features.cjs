const path = require('node:path')
const fs = require('node:fs')
const { execFileSync } = require('node:child_process')
const { _electron: electron } = require('playwright-core')

/**
 * 用真实桌面捕获 Pixmint 各功能状态，产出宣传视频用的原始截图。
 * 流程：Chrome 全屏打开本地文档 → Pixmint 真实截屏 → 真实框选/标注 → 截取窗口。
 * 产出到 docs/marketing/capture/shots/
 */

const APP_ROOT = path.resolve(__dirname, '../../..')
const ELECTRON = path.join(APP_ROOT, 'node_modules', 'electron', 'dist', 'electron.exe')
const DOC_IMAGE = path.join(__dirname, 'document-1920x1080.png')
const OUT = path.join(__dirname, 'shots')

fs.mkdirSync(OUT, { recursive: true })
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

async function waitForWindow(app, selector, timeout = 20000) {
  const started = Date.now()
  while (Date.now() - started < timeout) {
    for (const window of app.windows()) {
      try {
        if ((await window.locator(selector).count()) > 0) return window
      } catch {
        // 窗口可能已关闭
      }
    }
    await sleep(150)
  }
  throw new Error(`等待窗口超时: ${selector}`)
}

async function waitActive(app, timeout = 15000) {
  const started = Date.now()
  while (Date.now() - started < timeout) {
    if (await app.evaluate(() => globalThis.__snapglassOverlayActive?.())) return
    await sleep(120)
  }
  throw new Error('覆盖层未激活')
}

async function waitInactive(app, timeout = 8000) {
  const started = Date.now()
  while (Date.now() - started < timeout) {
    if (!(await app.evaluate(() => globalThis.__snapglassOverlayActive?.()))) return
    await sleep(120)
  }
}

async function newCapture(app, box) {
  await app.evaluate(() => globalThis.__snapglassShowOverlay?.())
  await waitActive(app)
  const overlay = await waitForWindow(app, '.overlay-root', 10000)
  await overlay.mouse.move(box.x1, box.y1)
  await overlay.mouse.down()
  await overlay.mouse.move(box.x2, box.y2, { steps: 10 })
  await overlay.mouse.up()
  await overlay.waitForSelector('.tooldock', { timeout: 8000 })
  await sleep(250)
  return overlay
}

;(async () => {
  if (!fs.existsSync(DOC_IMAGE)) {
    throw new Error('缺少 document-1920x1080.png，请先运行 render-document.cjs')
  }

  const app = await electron.launch({
    executablePath: ELECTRON,
    args: ['.', '--smoke-overlay'],
    cwd: APP_ROOT,
    env: { ...process.env, PIXMINT_FAKE_SCREEN: DOC_IMAGE }
  })

  try {
    const initial = await waitForWindow(app, '.overlay-root', 20000)
    await sleep(1600)
    await initial.keyboard.press('Escape')
    await waitInactive(app)

    const box = { x1: 220, y1: 150, x2: 1240, y2: 800 }

    // 1. 框选状态
    let overlay = await newCapture(app, box)
    await overlay.screenshot({ path: path.join(OUT, '01-selection.png') })
    console.log('SHOT 01-selection')

    // 2. 矩形标注
    await overlay.locator('.tb[title="矩形 / 椭圆"]').click()
    await sleep(200)
    const rectBtn = overlay.locator('[title="矩形"]')
    if (await rectBtn.count()) await rectBtn.first().click()
    await sleep(150)
    await overlay.mouse.move(380, 300)
    await overlay.mouse.down()
    await overlay.mouse.move(760, 520, { steps: 8 })
    await overlay.mouse.up()
    await sleep(250)
    await overlay.screenshot({ path: path.join(OUT, '02-rect.png') })
    console.log('SHOT 02-rect')

    // 3. 箭头标注（沿弧线拖拽，使用软件自身绘制的箭头）
    await overlay.keyboard.press('Escape')
    await sleep(200)
    overlay = await newCapture(app, box)
    await overlay.locator('.tb[title="线条 / 箭头"]').click()
    await sleep(200)
    // 默认是纯线条，必须显式选择"带箭头"，否则宣传片里只有一条弧线。
    const headOption = overlay.locator('[title="带箭头"]')
    if (await headOption.count()) await headOption.first().click()
    await sleep(150)
    await overlay.mouse.move(420, 660)
    await overlay.mouse.down()
    for (const [x, y] of [
      [520, 610],
      [650, 560],
      [800, 530],
      [940, 520]
    ]) {
      await overlay.mouse.move(x, y, { steps: 6 })
    }
    await overlay.mouse.up()
    await sleep(300)
    await overlay.screenshot({ path: path.join(OUT, '03-arrow.png') })
    console.log('SHOT 03-arrow')

    // 4. OCR 弹窗
    await overlay.locator('.act[title="识别选区文字"]').click()
    const ocr = await waitForWindow(app, '.ocr-root', 20000)
    await sleep(900)
    await ocr.screenshot({ path: path.join(OUT, '04-ocr.png') })
    console.log('SHOT 04-ocr')
    await ocr.keyboard.press('Escape').catch(() => {})

    // 5. 钉图：用更小的选区，钉出来更像一张浮窗卡片
    await sleep(500)
    overlay = await newCapture(app, { x1: 420, y1: 360, x2: 980, y2: 640 })
    await overlay.locator('.act').filter({ hasText: '钉图' }).click()
    const pin = await waitForWindow(app, '.pin-root', 15000)
    // 等后台 OCR 结束，避开发电机式的"识别文字中…"角标
    await sleep(2500)
    await pin.screenshot({ path: path.join(OUT, '05-pin.png'), omitBackground: true })
    console.log('SHOT 05-pin')
    await pin.keyboard.press('Escape').catch(() => {})

    // 6. GIF 录制控制条
    await sleep(500)
    overlay = await newCapture(app, box)
    await overlay.locator('.tb[title="录制 GIF"]').click()
    await overlay.waitForSelector('.rec-ctrl', { timeout: 8000 })
    await sleep(400)
    await overlay.screenshot({ path: path.join(OUT, '06-gif-setup.png') })
    console.log('SHOT 06-gif-setup')

    // 7. 视频录制控制条
    await overlay.keyboard.press('Escape')
    await sleep(400)
    overlay = await newCapture(app, box)
    await overlay.locator('.tb[title="录制视频"]').click()
    await overlay.waitForSelector('.rec-ctrl', { timeout: 8000 })
    await sleep(400)
    await overlay.screenshot({ path: path.join(OUT, '07-video-setup.png') })
    console.log('SHOT 07-video-setup')

    console.log('CAPTURE_ALL_DONE')
  } catch (error) {
    console.error('CAPTURE_FAILED', error)
    process.exitCode = 1
  } finally {
    await app.close().catch(() => {})
  }
})()
