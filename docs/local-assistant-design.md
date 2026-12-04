# Pixmint 本地智能助理 · 技术方案

- 版本：v1.0
- 日期：2026-11-11
- 状态：方案待评审
- 适用范围：Pixmint 桌面端（Windows 优先，架构兼容 macOS）

---

## 1. 目标与范围

### 1.1 目标

在 Pixmint 内集成本地智能助理，用户通过一个快捷输入窗口发一段内容，系统自动完成：

1. **记录待办**：从自然语言中抽出任务标题、时间、标签，写入本地任务库。
2. **设置提醒**：一次性提醒（"明天下午三点提醒我交稿"）和周期性提醒（"每周一上午九点提醒我开周会"）。
3. **检索本地资料**：对用户指定的本地目录建立索引，支持关键词检索，并在配置了大模型后支持基于本地资料的问答（带引用）。

### 1.2 非目标（本期不做）

- 多设备同步、账号体系、云端存储
- 日历双向同步（CalDAV/Google Calendar）
- 移动端
- 语音输入、唤醒词
- 团队协作、共享任务
- 自动操作其他软件（computer use）

### 1.3 设计原则

| 原则 | 含义 |
|---|---|
| 本地优先 | 数据全部存本机，默认不联网；云端模型是显式可选项 |
| 失败可降级 | 大模型不可用时，规则解析和关键词检索仍然工作，绝不阻塞记录 |
| 轻量集成 | 不引入 Python 运行时、不打包重型第三方平台，全部 TypeScript |
| 可靠提醒 | 睡眠唤醒、重启、时钟变化后不丢提醒，漏发有补发策略 |
| 可替换 | 存储层、LLM 层、检索层都做接口抽象，方便后续换实现 |

---

## 2. 产品形态与用户流程

### 2.1 入口

| 入口 | 说明 |
|---|---|
| 全局快捷键 | 默认 `Ctrl+Alt+J`（可配置；`Alt+Space` 被 Windows 占用，不适合） |
| 托盘菜单 | 新增「智能助理」项，打开快速输入窗口 |
| 任务列表窗口 | 从快速输入窗口或托盘进入，查看/编辑/完成待办 |
| 设置页 | 新增「智能助理」分区：模型、索引目录、通知、快捷键 |

### 2.2 核心流程

**记待办 / 设提醒**

```
用户按快捷键 → 快速输入窗（居中、置顶、失焦关闭）
  → 输入"明天下午三点提醒我交周报"
  → 解析管线：
      规则层（chrono-node zh + 中文周期词）
        ↓ 置信度高 → 直接落库
        ↓ 置信度低/有歧义 → 本地 LLM 结构化（可选）
        ↓ LLM 不可用 → 按纯文本待办落库
  → 写入 tasks + reminders
  → 窗口显示解析结果（标题、时间、重复规则），可一键修改
```

**到点提醒**

```
调度器 → Electron Notification（Windows toast）
  → 点击通知打开任务详情
  → 任务完成 / 稍后提醒（10 分钟 / 1 小时 / 明天）
```

**检索本地资料**

```
设置里选择索引目录 → 后台增量索引（解析 → 分块 → FTS5 入库）
  → 快速输入窗输入"上次那份报价单里的付款条款"
  → 关键词检索（FTS5）
  → 若配置了 LLM：把检索片段拼进 prompt，输出带出处的回答
```

---

## 3. 总体架构

### 3.1 技术底座（已核实）

| 项 | 现状 | 影响 |
|---|---|---|
| Electron | 40.9.3 | 主进程能力齐全 |
| Node | 24.14.1（Electron 内置） | 可用 `node:sqlite` |
| SQLite | 3.51.2（Electron 内置） | **FTS5 实测可用**，无需额外原生依赖 |
| 原生模块 | `onnxruntime-node` 1.22.0 已在依赖中 | 可直接做本地 embedding，不必引入 Transformers.js |
| IPC 校验 | `zod` 已在用 | 新接口沿用现有 `handle`/`on` 模式 |
| 现有存储 | 设置/授权/用量是 JSON Store | 助理数据量较大，单独用 SQLite |

> 注意：`node:sqlite` 目前仍标记为 experimental。方案里把数据库访问收敛到 `src/main/assistant/db.ts` 一个模块，后续如需换 `better-sqlite3` 只改这一层。

### 3.2 模块划分

```
src/main/
  assistant/
    db.ts                 # node:sqlite 连接、迁移、事务
    schema.ts             # 建表 SQL 与版本迁移
    capture.ts            # 输入 → 任务/提醒 的编排
    parser/
      rules.ts            # 中文规则 + chrono-node
      recurrence.ts       # 周期表达 → RRULE
      llm-parse.ts        # LLM 结构化（可选）
    scheduler.ts          # 提醒调度器
    indexer/
      scan.ts             # 目录扫描、过滤、增量判断
      parse.ts            # pdf/docx/md/txt 文本提取
      chunk.ts            # 分块
      embed.ts            # onnxruntime-node 本地向量（二期）
      fts.ts              # FTS5 写入与查询
    search.ts             # 检索 + 上下文拼装
    llm/
      provider.ts         # 统一接口
      ollama.ts           # 本地 Ollama
      openai.ts           # OpenAI 兼容（复用现有翻译配置）
      none.ts             # 无模型降级
    types.ts
  windows/
    assistant-window.ts   # 快速输入窗 + 任务列表窗
  ipc/
    assistant.ts          # IPC 注册（zod 校验）
src/renderer/src/assistant/
  QuickCapture.tsx        # 快速输入
  TaskList.tsx            # 任务列表
  SearchPanel.tsx         # 资料检索/问答
  assistant.css
tests/
  assistant-parser.test.ts
  assistant-recurrence.test.ts
  assistant-scheduler.test.ts
  assistant-search.test.ts
```

### 3.3 进程与线程

- 解析、调度、索引、检索全部在主进程执行；索引解析用 `utilityProcess` 或 worker 线程跑，避免阻塞截图链路（F1 响应是产品命脉，不能被索引拖慢）。
- 渲染层只做界面，所有数据操作走 IPC。

---

## 4. 数据模型

数据库文件：`%APPDATA%\snapglass\assistant.db`（与现有 `settings.json` 等同目录）。

### 4.1 表结构

```sql
-- 任务
CREATE TABLE tasks (
  id          TEXT PRIMARY KEY,
  title       TEXT NOT NULL,
  notes       TEXT,
  status      TEXT NOT NULL DEFAULT 'open',   -- open | done | archived
  due_at      INTEGER,                        -- epoch ms，可空
  priority    INTEGER NOT NULL DEFAULT 0,
  tags        TEXT,                           -- JSON 数组
  source      TEXT NOT NULL DEFAULT 'manual', -- manual | assistant
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL,
  completed_at INTEGER
);
CREATE INDEX idx_tasks_status_due ON tasks(status, due_at);

-- 提醒（一个任务可有多条提醒）
CREATE TABLE reminders (
  id           TEXT PRIMARY KEY,
  task_id      TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  kind         TEXT NOT NULL,                 -- once | recurring
  due_at       INTEGER,                       -- once 的触发时间
  rrule        TEXT,                          -- recurring 的 RRULE
  dtstart      INTEGER,                       -- recurring 起点
  timezone     TEXT NOT NULL DEFAULT 'Asia/Shanghai',
  next_at      INTEGER,                       -- 预计算的下次触发
  last_fired_at INTEGER,
  status       TEXT NOT NULL DEFAULT 'active',-- active | paused | done
  created_at   INTEGER NOT NULL
);
CREATE INDEX idx_reminders_next ON reminders(status, next_at);

-- 资料文档
CREATE TABLE documents (
  id          TEXT PRIMARY KEY,
  path        TEXT UNIQUE NOT NULL,
  title       TEXT,
  ext         TEXT,
  size        INTEGER,
  mtime       INTEGER,
  hash        TEXT,
  status      TEXT NOT NULL DEFAULT 'indexed',-- indexed | failed | skipped
  error       TEXT,
  indexed_at  INTEGER
);

-- 文档分块
CREATE TABLE chunks (
  id          TEXT PRIMARY KEY,
  doc_id      TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  ord         INTEGER NOT NULL,
  text        TEXT NOT NULL,
  start_offset INTEGER,
  end_offset  INTEGER,
  embedding   BLOB,                           -- Float32，二期
  embedding_model TEXT
);
CREATE INDEX idx_chunks_doc ON chunks(doc_id, ord);

-- FTS5 全文索引（中文用 trigram，实测可用）
CREATE VIRTUAL TABLE chunks_fts USING fts5(
  text,
  content='chunks',
  content_rowid='rowid',
  tokenize='trigram'
);
```

### 4.2 中文全文检索说明

- SQLite 默认 `unicode61` 分词器会把一整句中文当成一个 token，检索效果差。
- 实测 Electron 内置 SQLite 支持 **trigram** 分词，适合中文子串检索。
- trigram 对 1–2 个字的关键词不命中，查询层做兜底：短词走 `LIKE` 或前缀匹配。
- 二期需要更强分词时，可在写入前用词表/双字切分预处理，或换 FTS 实现，不影响表结构。

### 4.3 数据保留

- 完成任务默认保留 90 天，之后归档到 `tasks` 的 `archived` 状态，不物理删除。
- 文档索引保留到用户移除目录为止；删除目录时级联清理。

---

## 5. 输入解析管线

### 5.1 分层策略

```
原始输入
  → 第 1 层：规则解析（必跑，快，离线）
  → 第 2 层：置信度不足且启用了 LLM → LLM 结构化
  → 第 3 层：LLM 失败 → 整体作为任务标题，提醒时间留空
```

### 5.2 规则层

依赖：**chrono-node 2.10.3（MIT）**，已确认支持 `zh-hans` / `zh-hant`。

- 时间表达：「明天下午三点」「下周一」「三天后」「今晚八点」→ 交给 `chrono.zh.hans.parseDate`。
- 周期表达（chrono 不负责）用正则规则转换：
  - `每天` / `每日` → `FREQ=DAILY`
  - `每周一` / `每周三上午九点` → `FREQ=WEEKLY;BYDAY=MO`
  - `每月 15 号` → `FREQ=MONTHLY;BYMONTHDAY=15`
  - `每 N 天/周/月` → `FREQ=...;INTERVAL=N`
  - `工作日` → `FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR`
- 任务标题：去掉时间片段后的剩余文本；再清理「提醒我」「记得」等前缀。

### 5.3 LLM 结构化（可选）

- 输出严格 JSON，用 `zod` 校验：

```json
{
  "title": "交周报",
  "due_at": "2026-11-12T15:00:00+08:00",
  "recurrence": null,
  "tags": ["工作"],
  "confidence": 0.92
}
```

- 超时 8 秒，失败重试 1 次；整体失败按第 3 层处理。
- 提示词里固定注入「当前时间 + 用户时区」，避免模型猜年份。

### 5.4 歧义处理

- 解析出时间但无法确定是提醒还是截止时间：默认按「提醒时间」处理，并在确认条上显示原文。
- 周期 + 具体时间都缺失：只建任务，不建提醒。
- 输入是纯资料检索意图（"帮我找……"）：不建任务，走检索。

---

## 6. 提醒调度器

### 6.1 依赖选择

- **rrule 2.8.1（BSD-3-Clause）**：把 RRULE 展开为具体触发时间。
- 调度本身自己实现（约 150 行），不用 `node-schedule`：因为需要持久化、补发、暂停恢复，外部库反而要绕。

### 6.2 调度算法

1. 启动时读取 `reminders WHERE status='active' AND next_at IS NOT NULL`，建最小堆。
2. 取堆顶 `next_at`，`setTimeout` 到该时间（单定时器，避免大量 timer）。
3. 触发：写 `last_fired_at`，发通知，然后：
   - `once` → `status='done'`
   - `recurring` → 用 rrule 计算下一次 `next_at`，重新入堆
4. 任何增删改提醒后重建堆。

### 6.3 可靠性

| 场景 | 处理 |
|---|---|
| 睡眠/休眠 | `powerMonitor.on('resume')` → 重算所有提醒，过期未发的立即补发 |
| 应用重启 | 启动时扫描 `next_at < now` 的提醒，补发 |
| 关闭应用 | 提醒不触发；启动时按上一条补发合并（超过 24 小时的多次重复只提示一次汇总） |
| 时钟跳变 | 每次触发前后校验系统时间差，异常时重建堆 |
| 通知被系统屏蔽 | 记录「未能确认送达」，任务列表里高亮逾期提醒 |
| 同一时刻多条 | 合并成一条通知：「3 个待办到期」，点击打开列表 |

### 6.4 时区与 DST

- 存储时统一 epoch ms；周期规则保存 RRULE + IANA 时区。
- 中国无夏令时；macOS/海外用户按 `Intl.DateTimeFormat().resolvedOptions().timeZone` 计算。

---

## 7. 本地资料索引与检索

### 7.1 索引范围

- 用户显式选择目录（默认不索引任何目录）。
- 默认支持：`.md` `.txt` `.pdf` `.docx` `.html`
- 默认排除：`node_modules`、`.git`、`AppData`、隐藏目录、超过 20MB 的单文件、二进制文件。
- 单目录最多 50,000 个文件，超出提示分批。

### 7.2 解析

| 格式 | 方案 |
|---|---|
| md / txt / html | 直接读文本（html 去标签） |
| pdf | `pdf-parse`（MIT）提取文本；扫描版 PDF 提示需要 OCR（可复用 Pixmint 已有 OCR 能力，二期） |
| docx | `mammoth`（BSD-2-Clause）转纯文本 |

解析在 `utilityProcess` 中执行，主进程只收结果，防止大文件卡住 F1。

### 7.3 增量索引

1. 扫描目录，按 `path + size + mtime` 判断是否变化。
2. 变化的文件重新解析、分块；删除的文件级联删除 chunks。
3. 分块策略：按段落聚合约 400–600 字，重叠 80 字；保留 `start_offset` 便于跳转原文。
4. 索引状态通过 IPC 事件推给设置页（`assistant:index-progress`）。

### 7.4 检索

**一期（关键词）**

```sql
SELECT c.id, c.doc_id, snippet(chunks_fts, 0, '[', ']', '…', 12) AS snip
FROM chunks_fts f JOIN chunks c ON c.rowid = f.rowid
WHERE chunks_fts MATCH ?
ORDER BY rank LIMIT 20;
```

**二期（语义）**

- 本地 embedding：复用已依赖的 `onnxruntime-node`，加载 `bge-small-zh-v1.5` ONNX（模型约 100MB，首次使用下载，存 `%APPDATA%\snapglass\models\`）。
- 向量存 `chunks.embedding`（Float32 BLOB）。
- 个人规模（几万块）直接内存暴力余弦相似度即可，不必上向量数据库；超过 10 万块再考虑 `sqlite-vec`（需换 `better-sqlite3`）或 LanceDB。
- 混合排序：关键词得分 + 向量得分加权（0.4 / 0.6 起步，可调）。

### 7.5 问答（RAG）

- 取 Top 6 片段，拼成带编号的上下文，要求模型「只根据材料回答，并标注 [1][2]」。
- 回答下方展示来源文件与片段，点击可打开文件位置。
- 没有配置 LLM 时，只展示检索结果列表，不生成回答。

---

## 8. LLM 接入

### 8.1 统一接口

```ts
export interface LlmProvider {
  readonly id: 'none' | 'ollama' | 'openai-compatible' | 'bundled'
  readonly label: string
  complete(messages: ChatMessage[], opts?: { timeoutMs?: number }): Promise<string>
  embed?(texts: string[]): Promise<Float32Array[]>
}
```

### 8.2 提供方

| Provider | 说明 | 前提 |
|---|---|---|
| `none` | 默认。只用规则解析 + FTS 检索 | 无 |
| `ollama` | `http://127.0.0.1:11434`，支持 chat 和 embeddings | 用户自行安装 Ollama 并拉模型 |
| `openai-compatible` | 复用设置页现有「OpenAI 兼容接口」的地址/Key/模型 | 用户配置 |
| `bundled`（远期） | `node-llama-cpp` 内置 GGUF 小模型 | 体积增加 0.5–2GB，暂不做 |

### 8.3 降级策略

- 任何 LLM 调用失败 → 记日志、降级到规则层，不弹错误打断用户。
- 设置页显示当前模型状态（未配置 / 可用 / 不可达）。
- 云端模型调用前明确提示「内容将发送到 xxx」，可在设置里关闭。

### 8.4 推荐模型

- 本地中文短文本结构化：Qwen2.5-3B / 7B Instruct（Ollama 上现成）。
- Embedding：`bge-small-zh-v1.5`（MIT）。
- 云端：任意 OpenAI 兼容接口。

---

## 9. IPC 接口设计

沿用现有 `src/main/ipc` 的 `handle(name, zodSchema, fn)` 模式。

| 通道 | 方向 | 参数 | 返回 |
|---|---|---|---|
| `assistant:capture` | invoke | `{ text: string }` | `{ task, reminder?, parse: 'rule'\|'llm'\|'fallback' }` |
| `assistant:tasks:list` | invoke | `{ status?, query?, limit? }` | `Task[]` |
| `assistant:tasks:update` | invoke | `{ id, patch }` | `Task` |
| `assistant:tasks:complete` | invoke | `{ id }` | `Task` |
| `assistant:reminders:list` | invoke | `{}` | `Reminder[]` |
| `assistant:reminders:snooze` | invoke | `{ id, minutes }` | `Reminder` |
| `assistant:search` | invoke | `{ query, limit? }` | `SearchHit[]` |
| `assistant:ask` | invoke | `{ question }` | `{ answer, sources }` |
| `assistant:index:start` | invoke | `{ dirs: string[] }` | `{ jobId }` |
| `assistant:index:status` | invoke | `{}` | `IndexStatus` |
| `assistant:reminder-fired` | event → renderer | `Reminder` | — |
| `assistant:index-progress` | event → renderer | `{ done, total, current }` | — |

---

## 10. UI 设计要点

### 10.1 快速输入窗

- 无边框、圆角、居中、置顶，`Esc` 关闭，失焦 5 秒后关闭。
- 输入框下方实时显示解析预览：「任务：交周报 · 提醒：明天 15:00」。
- `Enter` 保存，`Shift+Enter` 换行，`Tab` 切换「记为任务 / 只搜索」。

### 10.2 任务列表

- 分组：今天 / 明天 / 本周 / 以后 / 无日期 / 已完成。
- 每行：完成勾选、标题、时间、周期标识、删除。
- 逾期任务标红并置顶。

### 10.3 设置页「智能助理」分区

- 启用开关、快捷键设置
- 模型：无 / Ollama（地址+模型名）/ OpenAI 兼容（复用现有配置）
- 索引目录列表、重新索引、清除索引
- 通知开关、免打扰时段
- 数据位置与「导出/清空数据」

### 10.4 通知

- 使用 Electron `Notification`，标题为任务标题，正文为时间/周期。
- 点击打开任务详情；提供「完成」「10 分钟后」「明天」按钮（Windows toast 的 actions 支持有限，降级为点击打开窗口后操作）。

---

## 11. 隐私与安全

| 项 | 设计 |
|---|---|
| 数据位置 | `%APPDATA%\snapglass\assistant.db`、模型 `models\` |
| 联网 | 默认零联网；仅当用户选择 Ollama（本机回环）或云端模型时才发起请求 |
| 云端提示 | 首次启用云端模型时弹窗说明会发送哪些内容，可随时关闭 |
| 索引范围 | 只索引用户显式选择的目录；不索引用户目录以外的路径 |
| 日志 | 不记录任务正文和文档内容，只记录错误码和耗时 |
| 导出 | 支持导出 JSON，便于用户迁移或备份 |
| 隐私政策 | 发布前补充「本地资料索引与助理数据存储」条款 |

---

## 12. 性能预算

| 操作 | 目标 |
|---|---|
| 规则解析（无 LLM） | < 30ms |
| 含 LLM 解析 | < 3s（超时 8s 降级） |
| 快速输入窗唤起 | < 150ms |
| 索引吞吐 | ≥ 100 个普通文档/分钟 |
| 检索（10 万块内） | < 100ms |
| 常驻内存增量 | < 80MB（不含本地模型） |
| 数据库体积 | 每 1 万块文本约 20–40MB |

索引和 embedding 全部放在 worker/utilityProcess，主进程只做调度。

---

## 13. 分阶段实施计划

### M1 · 基础闭环（约 1.5 周）

- SQLite 初始化与迁移
- 规则解析（chrono-node zh + 中文周期词）
- 任务 CRUD + 一次性提醒
- 快速输入窗 + 任务列表窗 + 托盘/快捷键入口
- 单元测试：时间解析、任务存储

**验收**：输入「明天下午三点提醒我交周报」→ 生成任务和提醒 → 到点弹出通知；重启应用后提醒仍在。

### M2 · 周期与可靠性（约 1 周）

- RRULE 展开、周期提醒
- 睡眠唤醒补发、重启补发、合并通知
- 稍后提醒、完成、暂停
- 测试：假时钟覆盖漏发/跨天/跨月

**验收**：设置「每周一 9 点」→ 连续两周按时提醒；睡眠 8 小时后唤醒能补发。

### M3 · 本地资料检索（约 1.5 周）

- 目录选择、扫描、增量索引
- pdf/docx/md/txt 解析、分块、FTS5
- 检索界面、来源跳转
- 测试：中文检索、增量更新、删除清理

**验收**：索引一个 Obsidian 库，输入关键词能在 100ms 内返回结果并定位原文。

### M4 · LLM 增强（约 1 周）

- LLM provider 抽象、Ollama / OpenAI 兼容
- LLM 结构化解析
- RAG 问答与引用
- 本地 embedding（可选子阶段）
- 测试：模型不可达时的降级路径

**验收**：配置 Ollama 后，口语化输入解析准确率明显提升；关闭网络后系统仍可记待办和关键词检索。

---

## 14. 技术选型与许可证

| 组件 | 用途 | 许可证 | 结论 |
|---|---|---|---|
| `node:sqlite`（Electron 内置） | 存储 + FTS5 | Node 内置 | 采用（实验特性，收敛在一层） |
| `chrono-node` 2.10.3 | 中文时间解析 | MIT | 采用 |
| `rrule` 2.8.1 | 周期展开 | BSD-3-Clause | 采用 |
| `pdf-parse` | PDF 文本 | MIT | 采用 |
| `mammoth` | DOCX 文本 | BSD-2-Clause | 采用 |
| `onnxruntime-node` | 本地 embedding | MIT | 已依赖，复用 |
| `bge-small-zh-v1.5` | 中文 embedding 模型 | MIT | 二期采用 |
| Ollama | 本地 LLM 服务 | MIT | 可选外部依赖 |
| `node-llama-cpp` | 内置模型 | MIT | 远期可选 |
| Khoj | 完整助理平台 | AGPL-3.0 | 不集成，仅参考 |
| AnythingLLM | 完整助理平台 | MIT | 不集成，设计参考 |
| Vikunja | 待办服务 | AGPL-3.0 | 不采用 |

---

## 15. 风险与对策

| 风险 | 影响 | 对策 |
|---|---|---|
| `node:sqlite` 仍标记 experimental | 升级 Electron 可能改动 API | 数据库访问收敛到 `db.ts`，必要时切 `better-sqlite3` |
| 中文时间/周期表达覆盖不足 | 解析错误 | 规则 + LLM 双层；确认条可手改；持续补测试用例 |
| 通知被系统屏蔽 | 用户漏看提醒 | 任务列表高亮逾期；设置页提供「发送测试通知」 |
| 索引大目录卡顿 | 影响截图主链路 | utilityProcess 索引、限流、可暂停 |
| 本地模型体积/性能 | 安装包变大 | 默认不内置模型，走 Ollama 可选 |
| PDF 扫描件无文本 | 检索不到内容 | 一期标注「需 OCR」，二期复用 Pixmint OCR |
| 用户误解为云服务 | 隐私顾虑 | 设置页明确标注本地存储，云端需手动开启 |

---

## 16. 待确认问题

1. 快捷键用 `Ctrl+Alt+J` 是否可以，还是你习惯别的组合？
2. 默认是否只支持「无模型」模式，Ollama 作为用户可选？还是希望安装包里内置小模型？
3. 索引目录默认范围：只让用户手动添加，还是首次启动时提示索引「下载」和「文档」目录？
4. 提醒通知是否需要「稍后提醒」的固定选项（10 分钟 / 1 小时 / 明天）？
5. 任务列表是否需要独立的常驻窗口，还是只在快速输入窗里展开列表？
6. 是否接受在隐私政策里加入本地资料索引的说明？

---

## 17. 附：模块依赖关系

```
assistant-window (renderer)
   │ IPC
src/main/ipc/assistant.ts
   ├── capture.ts ──> parser/rules.ts ──> chrono-node
   │                  parser/recurrence.ts ──> rrule
   │                  parser/llm-parse.ts ──> llm/*
   ├── scheduler.ts ──> db.ts ──> node:sqlite
   ├── indexer/* ──> utilityProcess ──> db.ts
   └── search.ts ──> fts.ts / embed.ts ──> llm/*
```

所有写入通过 `db.ts` 的事务封装，保证任务与提醒的一致性（建任务和建提醒在同一事务）。
