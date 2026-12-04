# Pixmint 真实界面素材流水线

目标：为宣传视频提供**真实应用界面**，不手绘仿真 UI，不截用户桌面。

## 组成

| 文件 | 作用 |
|---|---|
| `document.html` | 用作背景的"真实工作文档"，可替换成任意内容 |
| `render-document.cjs` | 把文档渲染成 1920×1080 PNG |
| `backdrop.cjs` | 备用全屏背景窗（当前未使用） |
| `capture-features.cjs` | 启动应用、框选、标注、OCR、钉图、录制，逐个截图 |
| `shots/` | 产出：真实界面截图 |

关键机制：覆盖层支持 `PIXMINT_FAKE_SCREEN` 环境变量，把它指向文档 PNG，
`--smoke-overlay` 就会把该图当作"屏幕内容"。UI 仍然是真实覆盖层，
背景 100% 可控，不会拍到用户桌面。

## 执行顺序

```bash
# 0. 改了主进程代码必须先构建，否则跑的是旧 out/
pnpm build

# 1. 渲染背景文档（1920×1080）
node docs/marketing/capture/render-document.cjs

# 2. 抓取各功能真实界面
node docs/marketing/capture/capture-features.cjs
```

产出：

- `01-selection.png` 框选 + 工具栏
- `02-rect.png` 矩形标注
- `03-arrow.png` 箭头标注
- `04-ocr.png` OCR 弹窗
- `05-pin.png` 钉图浮窗
- `06-gif-setup.png` GIF 录制待机
- `07-video-setup.png` 视频录制待机

## 生成视频

素材复制到 Remotion 的 `public/pixmint/` 后，用 `FeatureShort` 组合 + props 渲染：

```bash
cd "C:/Users/Administrator/Documents/ChatGPT/remotion视频制作"
pnpm exec remotion render FeatureShort out/feature-01-capture.mp4 \
  --props=props/01-capture.json --codec=h264 --crf=18
```

五个现成 props：`01-capture`、`02-pin`、`03-ocr`、`04-gif`、`05-video`。

## 合入背景音乐

```bash
ffmpeg -y -i out/feature-01-capture.mp4 -ss 300 -t 12 \
  -i "D:/video/YouTube背景音乐/Mist - Odonis Odonis.mp3" \
  -filter_complex "[1:a]loudnorm=I=-14:TP=-1.5:LRA=11,aresample=48000,afade=t=in:st=0:d=0.5,afade=t=out:st=11:d=1[a]" \
  -map 0:v -map "[a]" -c:v copy -c:a aac -b:a 192k -shortest \
  out/feature-01-capture-music.mp4
```

## 注意事项

1. **先 build 再 capture**：应用加载的是 `out/main`，改源码不构建等于没改。
2. **不要用真实截屏做素材**：曾因 Chrome 未进全屏拍到用户桌面与账号信息。
3. **箭头默认是纯线条**：需要先点"带箭头"，否则视频里只有一条弧线。
4. **裁剪要包含工具栏**：工具栏在选区下方，`crop` 高度不足会被裁掉。
5. 发布前逐条抽帧检查：选区边角、箭头头部、工具栏下沿、录制控制条。
