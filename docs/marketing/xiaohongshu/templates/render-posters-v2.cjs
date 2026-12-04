const path = require("path");
const fs = require("fs");
const { pathToFileURL } = require("url");
const { chromium } = require("D:/AI project/Pixmint/node_modules/playwright-core");

const here = __dirname;
const htmlPath = path.join(here, "posters-v2.html");
const outDir = path.join(here, "..", "out", "set-v2");

const posters = [
  ["p1", "01-f1-capture"],
  ["p2", "02-annotation"],
  ["p3", "03-pin"],
  ["p4", "04-ocr"],
  ["p5", "05-gif"],
  ["p6", "06-video"],
];

(async () => {
  fs.mkdirSync(outDir, { recursive: true });

  const browser = await chromium.launch({
    headless: true,
    executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe",
    args: ["--allow-file-access-from-files", "--font-render-hinting=none"],
  });

  const page = await browser.newPage({
    viewport: { width: 1080, height: 1440 },
    deviceScaleFactor: 2,
  });

  await page.goto(pathToFileURL(htmlPath).href, { waitUntil: "load" });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForFunction(() =>
    Array.from(document.images).every((img) => img.complete && img.naturalWidth > 0)
  );

  for (const [id, filename] of posters) {
    const el = page.locator(`#${id}`);
    await el.screenshot({ path: path.join(outDir, `${filename}.png`), animations: "disabled" });
    console.log(`rendered ${filename}.png`);
  }

  await browser.close();
})();
