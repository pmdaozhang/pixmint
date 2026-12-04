const path = require("path");
const fs = require("fs");
const { pathToFileURL } = require("url");
const { chromium } = require("D:/AI project/Pixmint/node_modules/playwright-core");

const here = __dirname;
const shotDir = path.join(here, "..", "..", "capture", "shots");
const outRoot = path.join(here, "..", "out", "drafts");
const ICON = pathToFileURL(path.join(here, "..", "assets", "icon.png")).href;

/* ---------------- 帖子数据 ---------------- */
const POSTS = [
  {
    slug: "01-annotation",
    cover: {
      kicker: "写给每天要做汇报的人",
      title: "截图之后，<br/><em>顺手把事做完。</em>",
      lede: "截完不用再拖进别的软件。箭头、文字、马赛克就在选区下面，标完直接复制。",
      img: "02-rect.png",
      foot: "截完直接标注",
    },
    detail: {
      kicker: "为什么截完还要再开一个软件？",
      title: "一个动作的事，<br/><em>不该拆成四步。</em>",
      points: [
        ["框选之后，工具条就在手边", "不用切窗口，也不用先保存再打开"],
        ["箭头、矩形、文字、马赛克、序号", "都在同一层工具条里，标完直接复制"],
        ["标错了可以撤销", "选中的元素还能拖动、调整大小"],
      ],
    },
    copy: {
      title: "截图之后还要开三个软件？我把它收成一个键",
      body: `以前截一张图，要截图工具截、编辑器标、再拖进文档，中间来回切窗口。

现在按 F1 框选，工具条就在选区下面：箭头、矩形、文字、马赛克、序号，标完直接复制。

不用保存中间文件，也不用把图拖来拖去。

一个动作做完的事，不该拆成四个软件。`,
      tags: "#截图工具 #Windows软件 #效率工具 #办公技巧 #职场干货 #电脑软件推荐",
    },
  },
  {
    slug: "02-ocr",
    cover: {
      kicker: "写给天天查资料的人",
      title: "网页不让复制？<br/><em>截一下就能拿走文字。</em>",
      lede: "不能复制的网页、PDF、图片，框选后直接变成可复制的文本。本地识别，截图不上传。",
      img: "04-ocr.png",
      foot: "本地 OCR · 截图不上传",
    },
    detail: {
      kicker: "手打一行字，其实要花几分钟",
      title: "能截图的内容，<br/><em>都能变成文字。</em>",
      points: [
        ["中英混排、代码、小字都能读", "小选区会自动放大再识别"],
        ["本地识别", "截图不出电脑，公司资料也放心"],
        ["识别完直接复制", "粘贴到文档、搜索框、聊天窗口都行"],
      ],
    },
    copy: {
      title: "网页不让复制？截一下就能拿走文字",
      body: `查资料的时候最烦这种：页面看着能选，右键就是不让复制；PDF 和图片里的字更是只能手打。

Pixmint 的做法是先截，再认。框选之后点「识别」，本地 OCR 直接把选区里的字变成可复制文本，中英混排、代码、小字都能读。

重点是本地识别，截图不上传。

一条资料从看到到用上，中间不该隔着一段手打。`,
      tags: "#OCR #文字识别 #效率工具 #Windows软件 #学习方法 #办公技巧",
    },
  },
  {
    slug: "03-pin",
    cover: {
      kicker: "写给要边看边写的人",
      title: "写稿最打断思路的，<br/><em>是来回切窗口。</em>",
      lede: "把参考图钉在屏幕最上层，拖动能挪、滚轮能缩、右键调透明度，还能开鼠标穿透。",
      img: "05-pin.png",
      foot: "钉图常驻最上层",
    },
    detail: {
      kicker: "看一眼切一次窗口，思路就断了",
      title: "让它一直<br/><em>浮在最上面。</em>",
      points: [
        ["按住拖动，滚轮缩放", "放在顺手的位置，不挡正文"],
        ["右键调透明度", "半透明对照，两边的字都能看清"],
        ["开鼠标穿透", "穿透之后不挡下面的点击，纯当参考"],
      ],
    },
    copy: {
      title: "写稿最打断思路的，是来回切窗口",
      body: `写稿查资料、临摹找参考、对数据核表格，最烦的是每看一眼就要切一次窗口，回来还得重新找到刚才打到哪里。

钉图的做法是把那张图钉在屏幕最上层：可以拖动、滚轮缩放、右键调透明度，还能开鼠标穿透，不挡下面的操作。

不用时关掉，用时一按就回来。

参考资料应该一直在手边，而不是在另一个窗口里等你去找。`,
      tags: "#钉图 #桌面效率 #效率工具 #Windows软件 #写作 #办公技巧",
    },
  },
  {
    slug: "04-gif",
    cover: {
      kicker: "写给要提 Bug 的人",
      title: "只发一张静态图，<br/><em>等于没说清楚。</em>",
      lede: "框选一块区域直接录 GIF，10 / 15 / 30 帧可选，最长 60 秒。发教程、提 Bug 都够用。",
      img: "06-gif-setup.png",
      foot: "GIF 录制",
    },
    detail: {
      kicker: "截图只说得出「哪里错了」",
      title: "说不出<br/><em>「怎么错的」。</em>",
      points: [
        ["框选区域直接录", "不用装第二个录屏软件"],
        ["10 / 15 / 30 帧可选", "文件大小和清晰度自己权衡"],
        ["录完先预览再保存", "不满意重录一遍就行"],
      ],
    },
    copy: {
      title: "提 Bug 只发一张静态图，等于没说",
      body: `截图只能说明"哪里错了"，说不清"怎么错的"。

框选一块区域直接录 GIF，10 / 15 / 30 帧可选，最长 60 秒，录完先预览再保存。

发给同事、贴进工单，比一段五分钟的录屏轻得多，对方点开就能看懂整个复现过程。

把过程录下来，比反复解释省时间。`,
      tags: "#GIF录制 #程序员 #bug #效率工具 #Windows软件 #职场干货",
    },
  },
  {
    slug: "05-video",
    cover: {
      kicker: "写给要讲操作的人",
      title: "讲清一个操作，<br/><em>录屏比打字快十倍。</em>",
      lede: "框选录像，麦克风和系统声音一起录，中途能暂停再继续，录完直接预览保存。",
      img: "07-video-setup.png",
      foot: "视频录制",
    },
    detail: {
      kicker: "打字解释三步，不如录三十秒",
      title: "该有声音的地方，<br/><em>就带上声音。</em>",
      points: [
        ["麦克风和系统声音都能录", "讲解和画面同时留下"],
        ["中途可以暂停再继续", "卡壳了不用从头来"],
        ["录完右下角直接预览", "保存或打开，不经过剪辑软件"],
      ],
    },
    copy: {
      title: "讲清一个操作，录屏比打字快十倍",
      body: `教同事用软件、给客户演示流程、录一段操作说明，光靠文字最容易来回解释。

框选录像，麦克风和系统声音一起录，中途可以暂停再继续，录完在右下角直接预览保存。

不用再进剪辑软件，也不用手忙脚乱切窗口。

能演示清楚的事，就别用文字来回确认。`,
      tags: "#录屏 #屏幕录制 #效率工具 #Windows软件 #职场干货 #教程",
    },
  },
  {
    slug: "06-code",
    cover: {
      kicker: "写给天天看报错的人",
      title: "报错在图片里，<br/><em>只能手打吗？</em>",
      lede: "日志截图、别人发来的报错图，框选识别，代码缩进和英文符号基本都能认出来。",
      img: "04-ocr.png",
      foot: "本地 OCR · 不上传",
    },
    detail: {
      kicker: "一行报错手打五分钟",
      title: "认出来，<br/><em>复制去搜。</em>",
      points: [
        ["中英混排和代码片段", "英文符号、缩进都能保留大致结构"],
        ["小选区自动放大", "字号很小也能识别"],
        ["本地识别不上传", "公司项目的报错也不担心外流"],
      ],
    },
    copy: {
      title: "程序员看报错，最想要的是能复制的文字",
      body: `报错在终端里、在日志截图里、在别人发来的图片里，手打一行就是几分钟，还容易打错一个字符。

截图之后直接识别，代码缩进和英文符号基本都能认出来，复制走就能搜。

本地识别，不上传，公司的报错也不用担心。

找 bug 的时间应该花在排查上，不是花在抄字上。`,
      tags: "#程序员 #代码 #OCR #效率工具 #Windows软件 #开发",
    },
  },
  {
    slug: "07-tray",
    cover: {
      kicker: "写给装了一堆工具的人",
      title: "好用的工具，<br/><em>是你几乎感觉不到它。</em>",
      lede: "平时就在托盘里，F1 全局唤起，没有账号，没有弹窗，最近 30 张截图随时能翻。",
      img: "01-selection.png",
      foot: "常驻托盘 · 按需出现",
    },
    detail: {
      kicker: "软件越装越多，桌面越来越乱",
      title: "需要时出现，<br/><em>不需要时消失。</em>",
      points: [
        ["默认常驻托盘", "不占任务栏，不弹窗"],
        ["F1 全局唤起", "快捷键可以自己改"],
        ["最近 30 张截图随时回看", "也能设置开机自启"],
      ],
    },
    copy: {
      title: "好用的工具，是你几乎感觉不到它在",
      body: `装了一堆软件，最后真正留下来的，是那个需要的时候一按就到、不需要时完全消失的。

Pixmint 平时就在托盘里，F1 全局唤起，没有账号，没有弹窗，最近 30 张截图随时能翻。

工具不该抢注意力。

它只需要在你需要的那一秒，刚好在。`,
      tags: "#Windows软件 #效率工具 #桌面整理 #电脑技巧 #软件推荐 #极简",
    },
  },
];

/* ---------------- 模板 ---------------- */
const CSS = `
  :root { --ink:#0b0d12; --blue:#0285ff; --muted:#58616f; --line:rgba(11,13,18,0.08); }
  * { box-sizing:border-box; margin:0; padding:0; }
  html,body { width:1080px; }
  body { font-family:"PingFang SC","HarmonyOS Sans SC","Microsoft YaHei","Noto Sans SC",sans-serif;
         -webkit-font-smoothing:antialiased; color:var(--ink); }
  .poster { position:relative; width:1080px; height:1440px; padding:62px 76px 54px;
    display:flex; flex-direction:column; overflow:hidden;
    background:
      radial-gradient(1100px 760px at 84% -14%, #d9e8ff 0%, rgba(217,232,255,0) 60%),
      radial-gradient(900px 680px at 4% 108%, #e6efff 0%, rgba(230,239,255,0) 58%),
      linear-gradient(180deg,#fcfdff 0%,#f2f7ff 100%); }
  .poster::after { content:""; position:absolute; inset:0;
    background-image:radial-gradient(rgba(2,133,255,0.10) 1px, transparent 1px);
    background-size:34px 34px;
    -webkit-mask-image:linear-gradient(180deg, rgba(0,0,0,0.32), transparent 52%);
    pointer-events:none; }
  .poster > * { position:relative; z-index:2; }
  .brand { display:flex; align-items:center; gap:13px; }
  .brand img { width:46px; height:46px; border-radius:12px; box-shadow:0 6px 16px rgba(11,13,18,0.14); }
  .brand .name { font-size:25px; font-weight:800; letter-spacing:0.2px; }
  .brand .sub { font-size:13px; color:var(--muted); letter-spacing:1.1px; margin-top:2px; }
  .index { position:absolute; right:76px; top:66px; font-size:16px; letter-spacing:2px;
    color:#8a93a3; font-weight:600; }
  .index b { color:var(--blue); font-weight:800; }
  .kicker { margin-top:46px; font-size:20px; color:var(--blue); font-weight:700; letter-spacing:0.5px; }
  h1 { margin-top:16px; font-size:74px; line-height:1.2; font-weight:900; letter-spacing:-0.5px; }
  h1 em { font-style:normal; color:var(--blue); }
  .lede { margin-top:20px; font-size:25px; line-height:1.62; color:#3b4453; max-width:900px; }
  .media { align-self:center; flex:0 0 auto; margin:auto 0; padding:16px; border-radius:24px;
    background:#fff; border:1px solid var(--line);
    box-shadow:0 22px 54px rgba(16,37,74,0.13), 0 4px 14px rgba(16,37,74,0.06); }
  .media img { display:block; width:896px; height:auto; border-radius:12px;
    border:1px solid rgba(11,13,18,0.06); }
  .points { margin-top:44px; flex:1; display:flex; flex-direction:column; gap:34px; justify-content:center; }
  .point { display:flex; gap:20px; padding:34px 32px; border-radius:20px; background:#fff;
    border:1px solid var(--line); box-shadow:0 12px 30px rgba(16,37,74,0.07); }
  .point .n { flex:0 0 44px; height:44px; border-radius:12px; background:#eaf3ff; color:var(--blue);
    font-weight:900; font-size:20px; display:flex; align-items:center; justify-content:center; }
  .point .t { font-size:30px; font-weight:800; line-height:1.35; }
  .point .d { margin-top:10px; font-size:22px; line-height:1.55; color:#5a6473; }
  .big { margin-top:auto; margin-bottom:auto; text-align:center; }
  .big .logo { width:120px; height:120px; border-radius:28px; margin:0 auto 34px;
    box-shadow:0 18px 40px rgba(11,13,18,0.20); display:block; }
  .big .word { font-size:104px; font-weight:900; letter-spacing:-1px; }
  .big .tag { margin-top:18px; font-size:28px; color:#4a5566; }
  .chips { margin-top:44px; display:flex; gap:12px; justify-content:center; flex-wrap:wrap; }
  .chip { padding:12px 20px; border-radius:999px; font-size:20px; color:#17427a;
    background:#fff; border:1px solid rgba(2,133,255,0.22); }
  .foot { margin-top:26px; display:flex; align-items:center; justify-content:space-between;
    font-size:17px; color:var(--muted); }
  .foot .left { display:flex; align-items:center; gap:9px; }
  .foot .dot { width:7px; height:7px; border-radius:50%; background:var(--blue); }
  .foot b { color:var(--ink); font-weight:700; }
`;

const brandRow = (idx, total) => `
  <div class="brand">
    <img src="${ICON}" alt="Pixmint" />
    <div><div class="name">Pixmint</div><div class="sub">WINDOWS 截图工具</div></div>
  </div>
  <div class="index"><b>${idx}</b> / ${total}</div>`;

function coverHTML(p, i, total) {
  return `<section class="poster" id="img1">
    ${brandRow(String(i + 1).padStart(2, "0"), String(total).padStart(2, "0"))}
    <div class="kicker">${p.cover.kicker}</div>
    <h1>${p.cover.title}</h1>
    <p class="lede">${p.cover.lede}</p>
    <div class="media"><img src="${pathToFileURL(path.join(shotDir, p.cover.img)).href}" alt="" /></div>
    <div class="foot">
      <div class="left"><span class="dot"></span><b>${p.cover.foot}</b></div>
      <div>pixmint.hugproducthub.top</div>
    </div>
  </section>`;
}

function detailHTML(p) {
  const points = p.detail.points.map(([t, d], k) => `
    <div class="point">
      <div class="n">${k + 1}</div>
      <div><div class="t">${t}</div><div class="d">${d}</div></div>
    </div>`).join("");
  return `<section class="poster" id="img2">
    ${brandRow("02", "03")}
    <div class="kicker">${p.detail.kicker}</div>
    <h1>${p.detail.title}</h1>
    <div class="points">${points}</div>
    <div class="foot">
      <div class="left"><span class="dot"></span><b>Pixmint</b></div>
      <div>一个工具，把截图后面的几步都接上</div>
    </div>
  </section>`;
}

function endHTML(p) {
  return `<section class="poster" id="img3">
    ${brandRow("03", "03")}
    <div class="big">
      <img class="logo" src="${ICON}" alt="Pixmint" />
      <div class="word">Pixmint</div>
      <div class="tag">截图之后，顺手把事做完。</div>
      <div class="chips">
        <div class="chip">F1 即取即用</div>
        <div class="chip">本地 OCR</div>
        <div class="chip">钉图</div>
        <div class="chip">GIF / 录屏</div>
        <div class="chip">无账号</div>
      </div>
    </div>
    <div class="foot">
      <div class="left"><span class="dot"></span><b>Windows 10 / 11 · 免费下载</b></div>
      <div>pixmint.hugproducthub.top</div>
    </div>
  </section>`;
}

function pageHTML(p, i, total) {
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8" />
<style>${CSS}</style></head><body>
${coverHTML(p, i, total)}
${detailHTML(p)}
${endHTML(p)}
</body></html>`;
}

/* ---------------- 渲染 ---------------- */
(async () => {
  fs.mkdirSync(outRoot, { recursive: true });

  const browser = await chromium.launch({
    headless: true,
    executablePath: "C:/Program Files/Google/Chrome/Application/chrome.exe",
    args: ["--allow-file-access-from-files", "--font-render-hinting=none"],
  });

  const page = await browser.newPage({ viewport: { width: 1080, height: 1440 }, deviceScaleFactor: 2 });

  for (let i = 0; i < POSTS.length; i++) {
    const p = POSTS[i];
    const dir = path.join(outRoot, p.slug);
    fs.mkdirSync(dir, { recursive: true });

    const htmlPath = path.join(dir, "post.html");
    fs.writeFileSync(htmlPath, pageHTML(p, i, POSTS.length), "utf8");

    await page.goto(pathToFileURL(htmlPath).href, { waitUntil: "load" });
    await page.evaluate(() => document.fonts.ready);
    await page.waitForFunction(() => Array.from(document.images).every(img => img.complete && img.naturalWidth > 0));

    for (const [id, name] of [["img1", "01-cover"], ["img2", "02-detail"], ["img3", "03-end"]]) {
      await page.locator(`#${id}`).screenshot({ path: path.join(dir, `${name}.png`), animations: "disabled" });
    }

    fs.writeFileSync(path.join(dir, "copy.md"),
      `# ${p.copy.title}\n\n${p.copy.body}\n\n${p.copy.tags}\n`, "utf8");

    console.log(`built ${p.slug}`);
  }

  await browser.close();
})();
