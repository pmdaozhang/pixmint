const path = require('node:path')
const { chromium } = require('playwright-core')

/** 把 document.html 渲染成 1920×1080 PNG，作为覆盖层的假屏幕。 */
;(async () => {
  const browser = await chromium.launch({
    executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    headless: true
  })
  const page = await browser.newPage({
    viewport: { width: 1920, height: 1080 },
    deviceScaleFactor: 1
  })
  await page.goto(`file:///${path.join(__dirname, 'document.html').replace(/\\/g, '/')}`)
  await page.waitForTimeout(600)
  await page.screenshot({ path: path.join(__dirname, 'document-1920x1080.png') })
  await browser.close()
  console.log('DOCUMENT_RENDERED')
})().catch((error) => {
  console.error('DOCUMENT_RENDER_FAILED', error)
  process.exit(1)
})
