# Pixmint 国内外分发与版本管理方案

- 日期：2026-11-16
- 状态：方向已定，尚未实施
- 适用：0.8.22 之后的迭代
- 关联：`memory/pixmint-app.md`、`memory/pixmint-deploy.md`、`memory/pixmint-billing-progress.md`

## 1. 已定决策

| 项目 | 决策 |
|---|---|
| 官网 | 国内/国外两套部署，共用一套代码（域名/路径待定） |
| appId | 国内/国外同一个 `com.pixmint.desktop`，加运行时通道锁 |
| 授权 | Windows + Mac 通用，3 台设备总计 |
| 国内价格 | ¥58 终身 |
| 海外价格 | $19.99 终身 |
| Mac 分发 | 官网 DMG 直接下载，不上 App Store |
| 下载服务器 | 暂用东京服务器，接受速度；后续再上国内 CDN |
| 海外支付 | Creem 暂缓，先不接（2026-11-16 调整） |

### 1.1 价格与套利策略（2026-11-16 定稿）

- 国内 ¥58 终身，海外 $19.99 终身。
- 两个官网只做运营隔离，**不作为价格 enforcement**；国外用户仍然可以打开国内站。
- 国内下单入口做大陆 IP 门槛：非大陆 IP 不显示/不提交国内订单，跳转国际站。
- 国内继续支付宝/微信人工收款；后台记录下单 IP、付款备注，人工审核拒绝明显非大陆订单。
- **不做授权地区锁**：授权继续全球通用，出差、留学、换机不受影响。
- 接受残余套利。不为翻墙/代付的少数用户增加实名验证或地区锁，成本不划算。
- 如果套利量显著，优先缩小价差（提高国内价或降低海外价），不加技术封锁。
- 监控指标：订单 IP 国家、支付方式、异常订单量、人工拒绝率。

## 2. 四条发布通道

| 通道 | 平台 | 安装包 | 更新清单 | 支付 |
|---|---|---|---|---|
| `win-cn` | Windows x64 | `Pixmint-Setup-<ver>-cn.exe` | `latest.yml`（cn 目录） | 国内人工收款码 |
| `win-intl` | Windows x64 | `Pixmint-Setup-<ver>-intl.exe` | `latest.yml`（intl 目录） | Creem |
| `mac-cn` | macOS universal | `Pixmint-<ver>-cn-universal.dmg` + `.zip` | `latest-mac.yml`（cn 目录） | 国内人工收款码 |
| `mac-intl` | macOS universal | `Pixmint-<ver>-intl-universal.dmg` + `.zip` | `latest-mac.yml`（intl 目录） | Creem |

四条通道共用一套代码、一个 SemVer 版本号，通过构建配置区分，不做代码分叉。

2026-11-16 调整：Creem 暂缓，`win-intl` / `mac-intl` 先保留构建位和能力位，不接海外支付；国内人工收款流程不变。

## 3. 官网分流

### 3.1 路径

2026-11-16 调整：改为国内/国外两套部署，共用一套代码。可以用两个域名或两个子域；下面的 `/cn/`、`/intl/` 只作为路径示例，不再强制单域名双路径。

- 国内站：中文、人民币、国内收款码、国内安装包。
- 国际站：英文、美元、海外支付（暂缓）、海外安装包。

根路径按以下顺序判断，不硬重定向：

1. 用户手动选择过的区域（cookie，优先级最高）。
2. 服务端 GeoIP（腾讯云/Cloudflare country header 或 MaxMind）。
3. 浏览器 `Accept-Language`。
4. 判断不出来时显示区域选择页。

顶部保留“当前为国内版 / 切换到国际版”的入口，VPN 和海外华人可以手动纠正。

### 3.2 下载路由

“自动下载”指自动选对链接，不自动开始下载：

1. 检测系统：Windows / macOS。
2. 检测架构：Windows x64；macOS universal（或按 Apple Silicon / Intel 分）。
3. 按区域选通道：`/downloads/win/cn/...`、`/downloads/win/intl/...`、`/downloads/mac/cn/...`、`/downloads/mac/intl/...`。
4. 主按钮下方保留“所有版本”列表，包含另一区域和另一平台，避免误判后找不到。

### 3.3 服务器目录

```
/var/www/pixmint/cn/index.html
/var/www/pixmint/intl/index.html
/var/www/pixmint/cn/release.json
/var/www/pixmint/intl/release.json
/var/www/pixmint-downloads/win/cn/
/var/www/pixmint-downloads/win/intl/
/var/www/pixmint-downloads/mac/cn/
/var/www/pixmint-downloads/mac/intl/
/var/www/pixmint-downloads/updates/win/cn/latest.yml
/var/www/pixmint-downloads/updates/win/intl/latest.yml
/var/www/pixmint-downloads/updates/mac/cn/latest-mac.yml
/var/www/pixmint-downloads/updates/mac/intl/latest-mac.yml
```

保留按通道的软链，例如 `/download/win/cn`、`/download/mac/intl`，发版只更新软链。

### 3.4 SEO 与资源

- `hreflang`：`zh-CN` 与 `en`，各自 canonical、sitemap。
- 国内版不加载 Google Analytics 等不稳定资源。
- 价格、支付、法务、退款政策按区域分别渲染。
- 下载文件加 `sha256`，页面可校验。

## 4. 应用通道与 appId

### 4.1 为什么用同一个 appId

`appId` 是应用身份证，不是显示名。当前值 `com.pixmint.desktop` 保持不变。同一个 appId 意味着：

- 系统只认一个 Pixmint，后安装的通道覆盖先安装的，不会出现两个图标。
- 用户数据、待办、生词本、授权状态连续。
- 只有一个实例抢 F1 全局快捷键，不会和另一个通道打架。
- macOS 权限（屏幕录制、辅助功能）跟 bundle id 绑定，换通道不需要重新授权。

如果用两个 appId，会变成两个软件：两套数据、两个托盘、两个 F1 注册者，问题远大于收益。

### 4.2 通道锁

- 首次启动把 `channel=cn|intl` 写入用户数据（例如 `channel.json`）。
- 启动时比较编译进包里的 channel 和已存 channel。
- 不一致时弹一次提示：“你安装的是国际版，当前数据来自国内版。数据会保留，支付方式和默认语言会切换，是否继续？”
- 用户确认后切换并记录；取消则退出，不写数据。
- 更新源在构建时写死，CN 包只查 CN 清单，不会自动跨区升级。

### 4.3 通道配置

新增构建配置，不把区域判断散落在代码里：

```
build/channels/cn.json
build/channels/intl.json
```

包含：更新源、支付地址、默认语言、法务链接、价格接口参数、默认 AI/翻译服务、分析统计开关。代码只读 `channel` 配置。

## 5. 构建与更新

### 5.1 构建命令

```
pnpm release:win:cn
pnpm release:win:intl
pnpm release:mac:cn
pnpm release:mac:intl
```

每次构建输出到独立目录，避免互相覆盖：

```
release/win/cn/
release/win/intl/
release/mac/cn/
release/mac/intl/
```

### 5.2 更新清单

- 每个通道一个独立目录，目录内使用 electron-updater 的标准文件名：Windows `latest.yml`，macOS `latest-mac.yml`。不直接改文件名，避免更新器找不到清单。
- 客户端按通道 `setFeedURL` 指向各自目录。
- macOS 同时需要签名的 `.zip`（`.dmg` 不用于自动更新）。
- 每份清单带 `version`、`files`、`sha512`、`releaseDate`、`releaseNotes`。
- 客户端 `electron-updater` 按通道 `setFeedURL`，不允许运行时改区域。

### 5.3 签名

- Windows：代码签名证书（OV/EV）。当前安装包未签名，国际版上线前必须解决，否则 SmartScreen 会明显影响转化。
- macOS：Apple Developer Program + Developer ID Application + `notarytool` 公证 + hardened runtime。
- 证书和密钥只放 CI Secrets，不进仓库。

### 5.4 CI

- GitHub Actions 矩阵跑四个目标；macOS 构建必须用 `macos-*` runner。
- Windows 构建可以在本机或 CI；macOS 签名/公证必须在 macOS。
- 产物保留 sha256 和最近两个版本，支持回滚。

## 6. 支付与授权

### 6.1 统一订单模型

| 字段 | 说明 |
|---|---|
| `provider` | `manual` / `creem` |
| `channel` | `cn` / `intl` |
| `platform` | `win` / `mac` |
| `currency` | `CNY` / `USD` |
| `amount_cents` | 最小货币单位 |
| `external_id` | Creem 订单号，用于 webhook 幂等 |
| `status` | pending / paid / refunded / revoked |

### 6.2 Creem

- 作为 Merchant of Record 负责收款、税费、退款。
- 需要 webhook（建议 `/v1/pay/webhook/creem`）、签名校验、`payment_events` 幂等。
- 退款/拒付回调后撤销或冻结对应授权。
- 开通时确认：支持的收款国家/地区、提现方式、桌面软件一次性买断是否在允许品类内。
- KYC：身份/营业执照、收款账户（Payoneer/Wise 等）、税务表。

### 6.3 授权

- 一份授权同时覆盖 Windows 和 Mac，最多 3 台设备总计。
- `devices` 表增加 `platform` 字段；服务端统计“2 台 Windows + 1 台 Mac”。
- 授权仍是 Ed25519 离线签名；国内买的授权到国外可用，反之亦然。
- 设备解绑、重装恢复逻辑不变；3 台上限不变。

### 6.4 价格

| 通道 | 价格 | 币种 | 税费 |
|---|---|---|---|
| `cn` | ¥58 | CNY | 按国内实际处理 |
| `intl` | $19.99 | USD | 建议前台含税，Creem 按地区代扣 |

客户端不写死价格，通过 `/v1/plans?channel=...&currency=...` 获取。

## 7. Mac 版

### 7.1 分发

- 官网直接下载 `.dmg`，不上 App Store。
- 安装包 universal（Intel + Apple Silicon），体积大但用户不用选架构。
- 自动更新使用签名 `.zip` + `latest-mac-cn.yml` / `latest-mac-intl.yml`。
- 需要 Apple Developer Program、Developer ID、公证、hardened runtime。

### 7.2 权限

- 屏幕录制权限（系统设置 → 隐私与安全性 → 屏幕录制）。
- 全局快捷键/辅助功能如需要，单独引导。
- 首次启动要有清晰的授权检查页，否则用户会以为截图坏了。

### 7.3 平台能力

当前 macOS 平台能力是占位实现，必须补齐：

- 屏幕捕获（替换 Windows Graphics Capture / PowerShell 路径）。
- 窗口查询与吸附。
- OCR（PaddleOCR/ONNX 的 darwin 运行库当前被构建配置排除）。
- 录制、剪贴板、托盘、快捷键、开机启动的 macOS 适配。
- 更新器支持 macOS（当前非 Windows 直接禁用）。

## 8. 版本管理与发布流程

### 8.0 平台差异的处理原则

平台功能不可能同时对齐，但版本管理不能因此分叉。采用“一条版本序列 + 能力矩阵”：

- **一条产品版本序列**：`package.json` 只有一个 version，所有产物都从同一个 tag 构建。
- **同一 commit 必须能产出四个包**：平台不支持的代码必须在 Provider 层隔离，用能力开关关闭；不能因为 Mac 不支持某个功能就开一条 Mac 分支。
- **平台差异只允许出现在两处**：`PlatformServices` / Provider 实现，以及 `platform-capabilities` 能力声明。业务代码里不允许散落 `process.platform` 判断。
- **区域差异只允许出现在 channel 配置**：支付、语言、法务、更新源、价格；不改业务代码。
- **版本号只代表代码基线，不代表功能对等**：`0.9.4` 在 Windows 和 Mac 上代表同一份代码，不代表同一组能力；能力由清单声明。
- **发布节奏独立**：Windows 可以先发，Mac 可以晚发；Mac 没发的版本号跳过，但下次仍从同一 tag 构建。网站按平台显示各自最新版本。
- **平台状态独立**：`platformStatus: stable | beta`；Mac 核心能力对齐前标 beta。
- **不设第二条版本线**：独立版本线会增加构建、测试、支持、发版说明四份成本，收益只是数字好看，不做。

### 8.1 版本号规则

- 一条 SemVer 序列。MAJOR 表示兼容性或授权契约破坏，MINOR 表示新增能力，PATCH 表示修复。
- 通道只出现在产物名和清单里，不用 `0.9.0-cn` / `0.9.0-mac` 这种 prerelease 后缀。
- 同一平台内 CN / INTL 尽量同版本；允许单通道 patch 分叉，发布记录写明原因。
- 平台可以停留在较旧版本。网站按平台显示 latest，不强行把两个平台的版本号对齐。
- 兼容性契约单独版本化：`settingsSchemaVersion`、`licenseTokenVersion`、`releaseManifestSchemaVersion`、`apiVersion`。不要和 App 版本混用。

### 8.2 发布清单必须带的能力声明

每份 `release.json` 至少包含：

```json
{
  "schemaVersion": 1,
  "product": "Pixmint",
  "version": "0.9.0",
  "platform": "mac",
  "channel": "intl",
  "platformStatus": "beta",
  "minOs": "macOS 13",
  "capabilities": {
    "screenCapture": "full",
    "windowSnap": "full",
    "controlSnap": "planned",
    "systemAudio": "unsupported",
    "scheduledShutdown": "planned"
  },
  "downloads": {}
}
```

客户端、官网、发版说明、测试都从这份能力声明读取，不允许各自维护一份。

### 8.3 发布检查单

1. 冻结代码，确定版本号，按平台 + 通道写发版说明，不再用一份通用说明。
2. 从同一个 tag 构建四件套；某个平台构建失败视为可移植性缺陷，不允许开分支绕过。
3. Windows 签名；macOS 签名 + 公证。
4. 每包冒烟：安装、启动、F1 截图、授权激活、检查更新、支付链接、语言。
5. 能力门控检查：`unsupported` / `planned` 的功能在 UI 中必须隐藏或置灰，并给出说明；不允许点了才报错。
6. 上传通道目录，生成 sha256，更新四份更新清单和两份 `release.json`（带 `platform`、`platformStatus`、`capabilities`）。
7. 验证国内 IP、海外 IP、VPN、手动切换四条路径都能下对包；验证每个平台的 latest 版本显示正确。
8. 回滚：保留最近两个版本；注意当前 `electron-updater` 设置 `allowDowngrade = false`，不能只把清单指回旧版本，旧版本不会被安装。回滚必须发一个版本号更高的“回滚包”，或显式走签名降级通道。

### 8.4 回滚

- 每个通道保留最近 2 个版本。
- **不能只改清单回退**：`src/main/updater.ts` 里 `allowDowngrade = false`，客户端会拒绝旧版本。正确做法是发布一个版本号更高、内容回退的修复包；或者为回滚单独实现受控降级（签名校验 + 明确开关），并实测。
- 授权服务回滚单独走数据库备份，不与客户端回滚混在一起。
- 回滚演练必须包含“已升级到坏版本的客户端能否被拉回来”，不能只验证新装用户。

## 9. 当前 0.8.22 差距评估

结论：**0.8.22 是 Windows 单通道版本。四条通道里只有 `win-cn` 基本成立；`win-intl` 缺支付、默认语言和独立更新源；`mac-cn` / `mac-intl` 还不成立。**

### P0：做国际版销售或 0.9.0 通道版之前必须处理

| # | 项目 | 现状 | 需要调整 | 位置 |
|---|---|---|---|---|
| 1 | 构建通道 | 单一 `appId`、单一 `artifactName`、单一 `publish.url` | 增加 channel 配置、产物后缀、四套输出目录和更新源 | `electron-builder.yml` |
| 2 | 更新器 | 非 Windows 直接禁用；单一 feed，仅支持环境变量覆盖 | 按 channel 设置 feed；支持 macOS；增加通道隔离测试 | `src/main/updater.ts` |
| 3 | 官网 | 生产页不在仓库：服务器 `index.html` 81KB，仓库 `official-site/index.html` 59KB 且是演示页（下载按钮弹“演示页”提示） | 先把生产页收回仓库并作为唯一来源，再做 `/cn/` `/intl/` 分流 | `official-site/`、服务器 `/var/www/pixmint` |
| 4 | 发布元数据 | 单一 `release.json`；本地 `release/release.json` 还停在 0.8.3，服务器是 0.8.22 | 按通道/平台生成清单并纳入构建流程 | `release/`、服务器 |
| 5 | 授权/订单 | `orders.provider` 只接受 alipay/wechat；`devices` 没有 platform；无 currency、无 Creem | 增加 provider=creem、currency、platform；加 webhook 幂等和退款撤销 | `server/license/app.py` |
| 6 | 购买 UI | `PURCHASE_PLANS` 只有 ¥58 一条；只走人工收款 | 按 channel/currency 取套餐；增加 Creem checkout | `src/shared/license.ts`、`src/renderer/src/purchase/PurchaseApp.tsx` |
| 7 | 代码签名 | 未签名 | Windows 代码签名；macOS Developer ID + 公证 | 构建/CI |
| 8 | Mac 平台 | `createPlatformServices` 在 darwin 返回 unavailable；OCR 非 Windows 直接报错；`onnxruntime` 的 darwin 被排除 | 实现 macOS capture/window query/OCR/recording 适配；放开 darwin 运行库 | `src/main/platform/index.ts`、`src/main/ocr/index.ts`、`electron-builder.yml` |

### P1：国际版/ Mac 上线前完成

| # | 项目 | 现状 | 需要调整 | 位置 |
|---|---|---|---|---|
| 9 | 通道锁 | 无 channel 概念 | 增加 `channel` 设置项、首次写入、启动比对和切换提示 | `src/shared/types.ts`、`src/main/settings-utils.ts` |
| 10 | 默认语言 | 默认 `zh-CN`；已有 en-US 文案 | 国际通道默认 en-US；检查英文覆盖完整性 | `settings-utils.ts`、`shared/i18n.ts` |
| 11 | 更新清单路径 | 单一 `latest.yml` | 改为按 win/mac × cn/intl 分目录，目录内仍用标准 `latest.yml` / `latest-mac.yml` | 构建配置 |
| 12 | 官网法律页 | 仓库内没有隐私政策/用户协议/退款政策 | CN/INTL 各一套，含 PIPL/GDPR、退款、税务说明 | 官网 |
| 13 | 下载目录 | 单目录 `/downloads/` | 按 win/mac × cn/intl 分目录；保留按通道软链 | nginx/服务器 |
| 14 | CI | 只有 `release:win` | 四目标矩阵；macOS runner；产物校验和 | `package.json`、CI |
| 15 | Mac 权限引导 | 无 | 屏幕录制/辅助功能授权检查页 | Mac 端 |
| 16 | 退款/拒付 | 仅人工订单 | Creem webhook 撤销授权；订单状态机 | 授权服务 |
| 17 | 版本基线 | 0.8.22 | 通道能力作为 `0.9.0` 发布；0.8.x 只做 Windows 修复 | 发布计划 |

### P2：后续优化

| # | 项目 | 需要调整 |
|---|---|---|
| 18 | 国内 CDN | 东京速度不可接受时，上腾讯云 COS/CDN + 备案 |
| 19 | 分析统计 | 分区域、隐私友好、EU 同意管理 |
| 20 | 税务/发票 | 国内开票政策；Creem MoR 税务展示 |
| 21 | 支持体系 | 中英文支持渠道、时区、退款 FAQ |
| 22 | 价格实验 | 区域购买力定价、促销 |

### 当前版本建议

- 0.8.x 继续只维护 `win-cn`，不要临时往 0.8.x 里塞国际版逻辑。
- 下一个版本定为 `0.9.0`，主题就是“四通道分发 + Creem + Mac 基础能力”。
- 0.9.0 的 `win-cn` 可以先发；`win-intl` 要等 Creem 和签名就绪；`mac-*` 要等 macOS 平台能力补齐。
- 先把生产官网收回仓库，停止“线上 81KB、仓库 59KB”的双源状态。

## 10. 后续迭代必须遵守的约束

每个新功能、每个版本都按这张表自查：

| 维度 | 必须回答 |
|---|---|
| 通道 | 这个功能在 cn / intl 有差异吗？差异放配置还是代码？ |
| 平台 | Windows / macOS 都能用吗？不能的话是隐藏、降级还是提示？ |
| 授权 | 免费/Pro 边界是什么？跨平台授权是否仍然成立？ |
| 支付 | 国内人工收款和 Creem 都能覆盖吗？退款/拒付怎么处理？ |
| 语言 | 中文/英文文案是否完整？默认语言是否跟通道一致？ |
| 更新 | 这个版本走哪条更新源？会不会跨通道升级？ |
| 法务 | 隐私、条款、退款、税务是否需要更新？ |
| 数据 | 是否新增用户数据？是否需要迁移、导出、删除？ |
| 遥测 | 是否采集数据？区域和同意管理是否处理？ |
| 回滚 | 出问题能否只回退该通道，不影响另一区域？ |

## 11. 实施阶段

| 阶段 | 内容 | 验收 |
|---|---|---|
| A | 官网生产页收回仓库；channel 配置；四目标构建；四套清单 | 同一份代码产出 4 个包，互不覆盖；官网源与线上一致 |
| B | 官网 `/cn/` `/intl/`、GeoIP + 手动切换、按系统/区域选下载链接 | 国内/海外/VPN 三条路径都下对包 |
| C | Creem webhook、统一订单表、授权 platform 字段、$19.99 套餐 | 海外测试订单自动发授权；国内人工流程不受影响 |
| D | macOS capture/OCR/recording 适配、CI、公证、DMG/ZIP、更新 | Mac 能安装、能截图、能更新、Gatekeeper 不拦 |
| E | 代码签名、法务页、发布检查单、回滚演练 | 四条通道各自可发布、可回滚 |

## 12. 未决事项

1. $19.99 前台是否含税（建议含税）。
2. 国内 ¥58 与海外 $19.99 是否都承诺 1.x 免费更新（建议一致）。
3. Creem 支持的收款地区、提现方式、桌面软件品类是否满足。
4. Windows 代码签名证书选 OV 还是 EV。
5. Apple Developer 账号主体（个人/公司）。
6. `win-cn` 与 `win-intl` 是否必须同版本同天发布。
7. 国内 CDN/备案是否在 0.9.x 内做。
8. Mac 版是否首发就支持录制/OCR 全功能，还是先截图/标注/贴图。

## 13. 相关文件

- 构建：`electron-builder.yml`
- 更新器：`src/main/updater.ts`
- 平台适配：`src/main/platform/index.ts`、`src/main/platform/types.ts`
- 授权服务：`server/license/app.py`
- 购买 UI：`src/shared/license.ts`、`src/renderer/src/purchase/PurchaseApp.tsx`
- 设置：`src/shared/types.ts`、`src/main/settings-utils.ts`
- 官网：`official-site/`
- 服务器：`/var/www/pixmint/`、`/var/www/pixmint-downloads/`
