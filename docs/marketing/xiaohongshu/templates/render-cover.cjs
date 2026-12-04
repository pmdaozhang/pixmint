const path = require("path");
const fs = require("fs");
const { pathToFileURL } = require("url");
const { chromium } = require("D:/AI project/Pixmint/node_modules/playwright-core");

const here = __dirname;
const htmlPath = process.argv[2] ? path.resolve(process.argv[2]) : path.join(here, "cover-v1.html");
const outPath = process.argv[3] ? path.resolve(process.argv[3]) : path.join(here, "..", "out", "cover-v1.png");
const targetId = process.argv[4] || "cover";

(async () => {
  fs.mkdirSync(path.dirname(outPath), { recursive: true });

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

  await page.locator(`#${targetId}`).screenshot({ path: outPath, animations: "disabled" });
  console.log(`rendered ${outPath}`);
  await browser.close();
})();
