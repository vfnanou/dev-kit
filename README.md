# Dev Kit · 开发小工具

An offline developer toolbox inside Mira — eight tool tabs in one page, plus eight agent tools so your agents compute instead of guessing. No network, no permissions.

Mira 的离线开发小工具（分类：`development`）：单页面八个标签，全部在本地计算；同时给智能体提供 8 个离线工具，让它把 JSON、正则、时间戳、Cron、哈希这些「容易算错」的东西交给工具算准。

## 三步使用

1. **安装**：Mira › 插件 › 添加 › 从 Git 安装 `vfnanou/dev-kit`（或选择本地文件夹）。
2. **打开**：右栏「应用 › 插件页面」或 ⌘K 搜「开发小工具 / Dev Kit」。
3. **使用**：选标签粘贴内容即可；或直接让智能体做——比如「这个 cron 什么时候跑？」「帮我校验这段 JSON」「这个时间戳是几点？」，它会自动调用插件工具（新会话生效）。

## 页面标签

### JSON
- **格式化 / 校验**：格式化（缩进 2 / 4 / Tab）、压缩、键排序；`⌘/Ctrl + Enter` 直接格式化
- 语法错误给出**行、列和中文原因**（尾随逗号、单引号、注释、缺冒号、BOM……），并在出错那一行下面用 `^` 标出位置
- 提醒**重复的键**和**超出 2^53 的整数**；值是 JSON 字符串时可一键「展开内层 JSON」
- 结果可复制、「放回输入」，或「→ 输入框」以 ```json 代码块追加到当前会话的输入框（不发送）
- **对比两份 JSON**：按 JSON 路径列出「+ 新增 / − 删除 / ~ 修改」；键顺序不同不算差异

### 文本对比（新）
- 左右各贴一段文本 / 代码 / 配置，**逐行对比**，改动的行里再**逐词高亮**具体改了什么（中文按字、英文按词）
- 「只看改动」（每处前后留 3 行）或「全文」；可忽略空白差异；A ⇄ B 交换
- 提示换行符不同（CRLF / LF）和末尾缺换行；「复制 diff」得到标准 unified diff，或 ```diff 送进输入框
- 输入即对比（两侧合计 40 万字符以内），更长的文本点「对比」

### 正则（RegExp）
- 输入即测：匹配数、交替高亮（零宽匹配用竖线标出）、逐条列出 `[起, 止)`、`$1 $2 …` 与命名组；开 `d` 标志还列出每组下标
- 标志可点选（`u` / `v` 互斥）；直接粘贴 `/pattern/flags` 会自动拆开；常用正则下拉；替换预览支持 `$1`、`$<name>`、`$&`
- 正则写错时给出**中文原因**（括号没闭合、量词前没有内容……）
- **防卡死**：检测 `(a+)+`、`(\w+\s?)*` 这类嵌套量词（ReDoS 风险），长文本上不自动运行，点「仍然运行」才跑

### 时间戳（Timestamp）
- 实时显示当前 Unix 秒 / 毫秒 / 本地时间，点一下就复制
- 按位数自动识别**秒 / 毫秒 / 微秒 / 纳秒**（也可手动指定），支持负数、小数和千分位；给出本地时间（含星期与偏移）、UTC、ISO 8601、RFC 2822、相对时间
- 日期 → 时间戳，可勾选「按 UTC 解释」

### Cron（新）
- 输入 cron 表达式，立刻给出**中文 + 英文说明**和**接下来 10 次运行的本地时间**（带「3 小时后」这样的相对时间，过期自动滚动）
- 支持 5 段（分 时 日 月 周）、6 段（秒在最前，Spring / Quartz / node-cron）、Quartz 7 段（加年）；`* , - /`、`JAN–DEC`、`MON–SUN`、`?`、`L`、`L-3`、`15W`、`LW`、`5L`、`1#2`，以及 `@daily`、`@weekly` 等宏
- 逐段拆解；写错时指出是哪一段、为什么；提醒「日和周都限定时 crontab 取『或』」「2 月 30 日永远不会运行」「夏令时跳过」
- 常用表达式下拉；一键复制「表达式 + 注释说明」

### 编解码（Encode）
- **Base64**：UTF-8 ↔ Base64 / base64url，解码兼容 URL 安全与缺 `=`，非 UTF-8 按十六进制显示
- **URL**：参数 / 整条 URL 两种模式，`+` 可视为空格；**URL 解析**成协议、主机、路径、查询参数表
- **JWT**：粘贴即解码 header / payload（不验证签名），解读 `exp / nbf / iat`；`alg: none` 标红

### 文本 · 哈希（Text · Hash）
- **哈希 / HMAC**：MD5、SHA-1、SHA-256、SHA-512，填密钥即 HMAC；hex / HEX / Base64
- **命名风格转换**、**转义 / 反转义**（JSON / HTML / `\uXXXX`）、**UUID v4 / v7**

### 颜色（新）
- 输入任意 CSS 颜色或用取色器：一次给出 **HEX、RGB、HSL、HSV、OKLCH、OKLab**，点击复制；超出 sRGB 的 OKLCH 会按降低色度映射并提示
- **WCAG 对比度**：填背景色，实时预览文字效果，给出对比度和 AA / AAA（正文、大字）、图标控件是否达标
- 不达标时给出**保持色相的修正色**（调亮或调暗到刚好 4.5 : 1），一键套用

## 给智能体的工具（新）

插件启用后，智能体在新会话里会看到这些工具（MCP 服务器 `mira-plugins`，名字为 `dev-kit_<工具名>`），并由随附的技能 `skills/dev-kit/SKILL.md` 告诉它何时调用：

| 工具 | 作用 |
|---|---|
| `json_check` | 校验 / 格式化 / 压缩 / 键排序 JSON；错误给出行:列 + 中英文原因 + 出错行与 `^`；重复键、大整数；`compare_with` 结构化对比 |
| `regex_test` | 正则在样例文本上的全部匹配、分组、命名组、替换预览；语法错误中文说明；检测 ReDoS（嵌套量词）默认不执行 |
| `jwt_decode` | 解码 JWT：header / payload、alg、exp / nbf / iat 的 UTC 与本地时间、是否过期、有效期；**从不验证或签发** |
| `hash` | MD5 / SHA-1 / SHA-256 / SHA-384 / SHA-512 与 HMAC；输入可为 UTF-8 / hex / base64 |
| `encode` | base64、base64url、url、url_full、html、unicode、json_string、hex 双向编解码 |
| `cron_explain` | cron 中英文说明、各字段、接下来 N 次运行时间（按指定时区），以及常见坑的提醒 |
| `time_convert` | 时间戳（秒 / 毫秒 / 微秒 / 纳秒）或日期字符串 ↔ UTC、指定时区时间、相对时间 |
| `color_convert` | HEX / RGB / HSL / HSV / OKLCH / OKLab 互转；配背景色时给 WCAG 对比度与达标修正色 |

工具与页面用的是**同一份计算代码**，结果一致；全部在本机沙箱里运行，不联网、不读写文件、不保存任何内容，每次调用都在毫秒级完成。

## 权限

| 权限 | 为什么 |
|---|---|
| （无） | 页面是纯沙箱页面；工具函数只做计算，不需要任何权限、不声明 `net` |

`functions`（`pro.mira/functions.js`）只用于上面 8 个智能体工具，超时 15 秒。

## 隐私

- 不联网（没有 `net`），所有计算都在本机完成
- 页面**会记住**上次的标签页、各项选项，以及 JSON / 对比 / 正则 / 时间戳 / 命名转换 / 文本对比 / Cron / 颜色的输入（插件 `user` 级 `space.storage`，仅本人可见，单项超过 20 万字符不存）。Base64、URL、JWT、哈希密钥、转义这些可能含令牌或密钥的输入**不会保存**
- 智能体工具不写存储，也不记录调用内容

## 文件

```
plugin.json                 清单（应用、8 个工具、functions、engines）
pro.mira/ui/kit.html        页面（自包含，无 CDN）
pro.mira/functions.js       智能体工具（与页面共用计算代码）
pro.mira/assets/            图标与封面
skills/dev-kit/SKILL.md     告诉智能体何时调用这些工具
```

## 更新 0.3.0

- 新增：**8 个智能体工具**（`json_check`、`regex_test`、`jwt_decode`、`hash`、`encode`、`cron_explain`、`time_convert`、`color_convert`）与技能说明 `skills/dev-kit/SKILL.md`，智能体遇到这类问题会调用工具而不是猜
- 新增「**文本对比**」标签：逐行 + 行内逐词 diff、只看改动 / 全文、忽略空白、换行符提示、复制 unified diff
- 新增「**Cron**」标签：5 / 6 / 7 段与 Quartz 扩展语法，中英文说明，未来 10 次本地运行时间，常见坑提醒
- 新增「**颜色**」标签：HEX / RGB / HSL / HSV / OKLCH / OKLab 互转、取色器、WCAG 对比度与修正色
- 正则：嵌套量词（ReDoS）检测，避免页面卡死；语法错误给出中文原因
- 哈希：SHA-512 在没有 `crypto.subtle` 的环境里也能算（内置实现）；新增 SHA-384（工具）
- 标签栏：标签变多后窄屏可横向滑动，两端渐隐提示，切换时自动滚到可见
- `engines` 设为 `>=0.0.931`（应用页面 + 智能体工具）

## 更新 0.2.0

- 修复：日期字符串无法识别时页面报错；Base64 解码不接受 base64url 和缺 `=` 的输入；非 UTF-8 内容被静默替换；URL 编码遇到不成对代理字符报错；`fillComposer` 被拒绝时仍提示「已填入」
- 修复：正则在 `u` / `v` 模式下零宽匹配落到代理对中间；非法标志被悄悄接受；相对时间、超大时间戳、1973 年以前的毫秒时间戳等问题
- 修复：切换语言后已有结果仍是旧语言
- 新增：JSON 错误中文原因 + `^` 标位、重复键 / 大整数提醒、缩进选择、内层 JSON、差异复制 / 送入输入框；正则标志点选、命名组与 `d` 下标、常用正则；微秒 / 纳秒、RFC 2822；URL 解析；「文本 · 哈希」标签；记住上次的输入；界面重做

---

## English

**Dev Kit** is an offline developer toolbox for Mira. Tabs: **JSON** (format / validate with line:column errors / diff), **Diff** (line + word-level text diff, unified-diff copy), **RegExp** (live matches, groups, replace preview, ReDoS guard), **Timestamp** (s / ms / µs / ns ↔ dates), **Cron** (5/6/7-field and Quartz syntax, Chinese/English description, next 10 local run times), **Encode** (Base64, URL, URL parser, JWT), **Text · Hash** (MD5 / SHA / HMAC, case, escapes, UUID v4 / v7) and **Color** (HEX / RGB / HSL / HSV / OKLCH / OKLab, WCAG contrast with a same-hue fix).

**Agent tools** (new in 0.3.0): `json_check`, `regex_test`, `jwt_decode`, `hash`, `encode`, `cron_explain`, `time_convert`, `color_convert` — the same code as the page, offline, no permissions; `skills/dev-kit/SKILL.md` tells agents when to use them.

**Three steps**: install from Git `vfnanou/dev-kit` (or a local folder) → open "Dev Kit" from Apps or ⌘K → pick a tab, or just ask your agent.

**Permissions**: none, no network. The page remembers your last inputs in per-user plugin storage (never tokens, keys or encoded text); the tools store nothing.

**0.3.0**: agent tools + skill; new Diff, Cron and Color tabs; regex ReDoS guard and Chinese error reasons; pure-JS SHA-512 fallback; scrollable tab strip.
