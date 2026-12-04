const path = require("path");
const { pathToFileURL } = require("url");
const { chromium } = require("D:/AI project/audio_type/_snapglass_app/node_modules/playwright-core");

const root = __dirname;
const htmlPath = path.join(root, "posters.html");
const outputDir = path.join(root, "images");

const posters = [
  ["p01", "01-cover"],
  ["p02", "02-screenshot-annotation"],
  ["p03", "03-pin"],
  ["p04", "04-local-ocr"],
  ["p05", "05-translate"],
  ["p06", "06-gif-recording"],
  ["p07", "07-video-recording"],
  ["p08", "08-quiet-tray"],
];

(async () => {
  const browser = await chromium.launch({
    headless: true,
    executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe",
    args: ["--allow-file-access-from-files", "--font-render-hinting=none"],
  });

  const page = await browser.newPage({
    viewport: { width: 1080, height: 1440 },
    deviceScaleFactor: 1,
  });

  await page.goto(pathToFileURL(htmlPath).href, { waitUntil: "load" });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForFunction(() =>
    Array.from(document.images).every((img) => img.complete && img.naturalWidth > 0)
  );

  for (const [id, filename] of posters) {
    const poster = page.locator(`#${id}`);
    await poster.screenshot({
      path: path.join(outputDir, `${filename}.png`),
      animations: "disabled",
    });
    console.log(`rendered ${filename}.png`);
  }

  await browser.close();
})();
