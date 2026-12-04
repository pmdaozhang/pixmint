# Pixmint Claude Code 入口

流程规则以工作区根 `../AGENTS.md` 为准，项目差异见同目录 `AGENTS.md`。开工先读这两个文件。

- 验证：`..\scripts\verify.ps1 -Path .`（typecheck / test / build）。
- 发布门禁：`node ..\scripts\review\release-gate.mjs --project .`。
- 纯问答、调研、规划走 P 级；写代码、改配置、改数据模型升级到 A/B 级。
- 不修改 `playground/`、`reference/`、`PRD.md`，除非用户明确要求。
- 与本文件冲突时以 `AGENTS.md` 为准；全局铁律一仍然最高。
