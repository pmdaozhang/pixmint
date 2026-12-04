# Pixmint 项目规则

> 流程规则以工作区根 `../AGENTS.md`（开发通用）和全局 `~/.claude/CLAUDE.md` 为准；本文件只写 Pixmint 自己的技术栈、命令、约定和验证方式，不复制通用流程条款。

## 技术栈

- 壳：Electron 40
- UI：React 19 + TypeScript 7
- 构建：electron-vite 6 + Vite 8
- 测试：Vitest 5 + Playwright Electron
- 包管理：pnpm
- 打包：electron-builder

## 目录

```
src/main/          Electron 主进程
src/preload/       contextBridge IPC
src/renderer/      React 渲染层
src/shared/        跨进程共享类型与纯逻辑
tests/             Vitest 单元测试
docs/              需求、测试用例、计划、CHANGELOG、ROADMAP
demos/            已确认的 HTML 交互 Demo（只读基准）
reference/         参考资料（只读）
PRD.md             产品 PRD（只读）
```

## 命令

```bash
pnpm install
pnpm dev
pnpm typecheck
pnpm test
pnpm build
pnpm smoke
pnpm smoke:capture
pnpm smoke:overlay
pnpm e2e:overlay
pnpm e2e:pin
pnpm soak:real-overlay
pnpm soak:memory
```

## 运行开发版（自测）

- 启动：`pnpm dev`（驻留托盘，不弹主窗口）。
- 进程名是 **`electron.exe`**，不是安装版的 `Pixmint.exe`；自检：`node scripts/pixmint-dev-status.mjs`。
- 呼出截图覆盖层：按 `F1`；关闭：托盘「退出」。
- 已有实例时先退出再启动，避免单例唤醒。
- **会员 / 非会员切换**：设置页「测试身份」二档——免费（默认）/ 会员，点一下即时生效、不用重启。**开关优先级最高**：选免费时，不管本机有没有付费授权，整个应用都按免费显示（授权文件保留）；切回会员时，付费拿到的授权照常生效。已打开的购买/分享窗会关闭后按新身份重开，设置窗和剪贴板窗原地刷新。选择记在 `userData/identity-test.json`；环境变量 `PIXMINT_DEV_LICENSE=pro|free` 只作首次启动的初始值兜底。打包版不显示该卡片，恒按真实授权。回归：`node e2e-test-identity.cjs`（切换）、`node e2e-identity-purchase.cjs`（免费付款→仍显示免费→切会员→已付费生效）、`node e2e-real-profile-check.cjs` / `e2e-real-profile-clipboard.cjs`（用真实资料，含真实授权）。切换前先退出所有开发版实例（单例锁）。

## 开发纪律

- 改交互或组件前，先按工作区根「设计相关」节的 Demo 规则出 Demo 给用户确认。
- 写代码前先读目标文件完整内容，列出影响范围与不修改文件。
- 只修改计划内文件，禁止顺手优化计划外文件。
- 不修改 `playground/`、`reference/`、`PRD.md`，除非用户明确要求。
- 每个功能必须配单测或 E2E；交付前运行 `powershell -NoProfile -ExecutionPolicy Bypass -File scripts\verify.ps1 -Path .`（typecheck + test + build + CHANGELOG 检查），有 FAIL 不得声称完成。
- 文档更新（CHANGELOG + ROADMAP）在验证通过后、Code Review 前完成。
- 发布前在项目根运行 `node scripts\review\release-gate.mjs --project .`，通过才可发布；项目基线见 `docs/reviews/baseline.json`，回归映射见 `docs/regression-map.md`。

## 资源与长跑验证

- 覆盖层、OCR、录制改动，提交前必须跑真实路径压测；`--smoke-overlay` 假画面只能测功能，不能作为内存结论。
- 截图按 Esc / 保存 / 复制 / 钉图关闭 / OCR 关闭分别验证；默认预算 32MB，保存/复制路径因系统文件写入和剪贴板占用分别为 48MB / 64MB，报告必须注明包含系统占用。
- 覆盖层真实路径 300 次：0 失败，p95 ≤ 500ms，private 增长 ≤ 32MB。
- 录制 3×590 秒：0 失败，无超过 1MB 的临时残留；private 增长 ≤ 64MB；结束后空闲 60 秒复测，工作集只记录不作为唯一判据。
- 以上预算为默认值，可在具体 feature 文档中调整，但不能取消。
- 内存测试必须每次使用不同截图；复用同一张图的结果无效。
- 无法通过应用代码释放的 Chromium 原生内存，必须给出进程重建兜底方案、触发阈值和用户可见代价。

## 平台约束

- Windows 使用 `desktopCapturer`，真实捕获需要普通交互桌面会话。
- macOS 需要屏幕录制权限；P2/P3 原生采集需在 Mac 实机验证。
- 不引入 GPL/AGPL 代码；第三方依赖只使用 MIT/Apache/BSD。

## UI 约束

- macOS 毛玻璃大圆角风格，Windows 用 CSS 透明与模糊模拟。
- 图标统一 24 网格线性 SVG，1.8px 描边。
- 线型下拉不显示文字，只显示线型预览。
- 手绘箭头必须使用稳定切线，不能取最后两个采样点。

## 同类一致性前置检查

改动涉及交互、组件、状态流、动效或文案风格时，动手前必须完成：

1. 读 `demos/` 里对应交互的既有 demo（视觉与交互基准），以及 `docs/features/` 对应需求文档。
2. 读本文件「UI 约束」节，确认图标、圆角、透明度、动效等约定。
3. 检索 `src/renderer/` 现有同类组件，确认命名、间距、状态处理、动效实现方式。
4. 若新实现与既有模式冲突：先向用户指出冲突与推荐做法，等确认，不默默换风格。
5. 交付前自查：本次改动是否与项目已有同类实现模式一致；不一致且无理由的，视为未完成。
