# Dev Kit · 开发小工具

An offline developer toolbox inside Mira — five small tool tabs in one page, no network, no permissions.

Mira 的离线开发小工具（分类：`development`），单页面五个标签，全部在本地计算：

## JSON
- **格式化 / 校验**：格式化（缩进 2 / 4 / Tab 可选）、压缩、键排序；`⌘/Ctrl + Enter` 直接格式化
- 语法错误给出**行、列和中文原因**（尾随逗号、单引号、注释、缺冒号、BOM……），并在出错那一行下面用 `^` 标出位置
- 提醒**重复的键**（只保留最后一个）和**超出 2^53 的整数**（格式化后会丢精度）
- 结果可复制、「放回输入」，或「→ 输入框」以 ```json 代码块追加到当前会话的输入框（不发送）
- 值本身是一段 JSON 字符串时（双重编码），可一键「展开内层 JSON」
- **对比两份 JSON**：结构化 diff，按 JSON 路径列出「+ 新增 / − 删除 / ~ 修改」；键顺序不同不算差异，数组按下标比较；可 A ⇄ B 交换、复制差异或送进输入框

## 正则（RegExp）
- 输入即测：匹配数、交替高亮（零宽匹配用竖线标出）、逐条列出 `[起, 止)` 下标、`$1 $2 …` 与命名组 `<name>`；开了 `d` 标志还会列出每组的下标
- 标志可点选：`g i m s u v y d`（`u` / `v` 互斥）；直接粘贴 `/pattern/flags` 会自动拆开
- 常用正则下拉（邮箱、手机号、URL、IPv4、日期命名组……）
- 替换预览：支持 `$1`、`$<name>`、`$&`，留空即删除匹配；未开 `g` 时提示只替换第一处
- 使用 JS `RegExp` 语义（含后行断言、`v` 标志）；零宽匹配按码点前进，不会死循环，最多列出 1000 处

## 时间戳（Timestamp）
- 实时显示当前 Unix 秒 / 毫秒 / 本地时间（含时区与 UTC 偏移），点一下就复制
- 时间戳 → 日期：按位数自动识别**秒 / 毫秒 / 微秒 / 纳秒**（也可手动指定），支持负数（1970 年以前）、小数和千分位；超出 JS 日期范围会明确提示。给出本地时间（含星期与偏移）、UTC、ISO 8601、RFC 2822、秒、毫秒、相对时间
- 也接受日期字符串，并说明是按 UTC 还是本地时间解释的
- 日期 → 时间戳：`datetime-local` 选择器，可勾选「按 UTC 解释」

## 编解码（Encode）
- **Base64**：UTF-8 文本 ↔ Base64；可输出 URL 安全（base64url）；解码同时接受标准与 URL 安全、缺 `=` 补位、带换行的输入，不是 UTF-8 时按十六进制显示字节
- **URL**：参数（`encodeURIComponent`）/ 整条 URL（`encodeURI`）两种模式，解码可把 `+` 视为空格
- **URL 解析**：拆出协议、主机、端口、路径、锚点，查询参数列成表（已解码，重复参数保留），可复制为 JSON；也接受 `a=1&b=2` 这样的纯查询串
- **JWT**：粘贴即解码 header / payload（base64url，不验证签名），解读 `exp / nbf / iat`（已过期 / 还剩多久 / 尚未生效）、有效期、`iss / sub / aud`；`alg: none` 会标红

## 文本 · 哈希（Text · Hash）
- **哈希 / HMAC**：实时计算 MD5、SHA-1、SHA-256、SHA-512（UTF-8），填密钥即得 HMAC；hex / HEX / Base64 输出；SHA 系列用 `crypto.subtle`，不可用时 SHA-1 / SHA-256 由内置实现兜底
- **命名风格转换**：camelCase、PascalCase、snake_case、CONSTANT_CASE、kebab-case、dot.case、Title / Sentence case，逐行转换
- **转义 / 反转义**：JSON 字符串、HTML 实体、`\uXXXX`
- **UUID**：v4（`crypto.getRandomValues`）或 v7（按时间排序），一次 1 / 5 / 10 / 50 个，可大写、去连字符

## 其它

- 无权限、无 `net`、无 `functions`：纯沙箱页面
- 跟随 Mira 主题变量（深浅色）与中英文界面（切换语言时已有结果会一起刷新），窄到 380px 也能用
- **会记住**上次的标签页、各项选项，以及 JSON / 对比 / 正则 / 时间戳 / 命名转换的输入（插件 `user` 级 `space.storage`，仅本人可见，单项超过 20 万字符不存）。Base64、URL、JWT、哈希密钥、转义这些可能含令牌或密钥的输入**不会保存**
- 所有按钮有悬停 / 键盘焦点样式，标签页支持 ← → 切换

## 更新 0.2.0

- 修复：日期字符串无法识别时页面报错（`toISOString` 抛 RangeError）；Base64 解码不接受 base64url 和缺 `=` 补位的输入；非 UTF-8 内容被静默替换成乱码；URL 编码遇到不成对代理字符时报错；`fillComposer` 被拒绝时仍提示「已填入」
- 修复：正则在 `u` / `v` 模式下零宽匹配会落到代理对中间；`gg`、`uv` 这类非法标志被悄悄接受；对象深度统计多算一层；「相对时间」超过 60 天就变成一个日期；超大时间戳只显示「无法识别」，现在会说明超出范围；1973 年以前的毫秒时间戳会被当成秒，现在可以手动指定单位
- 修复：切换语言后，已有的结果（JSON 状态、对比摘要、正则计数、时间戳、JWT）仍是旧语言
- 新增：JSON 错误中文原因 + 行内 `^` 标位、重复键 / 大整数提醒、缩进选择、内层 JSON 展开、差异复制 / 送入输入框
- 新增：正则标志点选、`/pattern/flags` 粘贴、命名组与 `d` 下标、常用正则
- 新增：微秒 / 纳秒、RFC 2822、星期与时区、按 UTC 解释
- 新增：URL 解析、整条 URL 编码模式、`+` 视为空格；JWT 粘贴即解码与更多声明解读
- 新增「文本 · 哈希」标签：MD5 / SHA / HMAC、命名风格转换、转义、UUID v7 与批量生成
- 记住上次的标签页与输入；界面重做（卡片、空状态提示、深色模式、窄屏）

## 本地试用 / 上架

```sh
P="C:/Users/<you>/.mirasim/bin/mirasim-publish"
$P plugin check <this dir>
$P plugin dev <this dir>        # 挂载后从右栏「应用 › 插件页面」或 ⌘K 打开「开发小工具」
$P plugin dev --off
```

上架：公开 GitHub 仓库（`plugin.json` 在根）+ topic `mira-plugin` + 与 `version` 一致的 tag，然后 `$P plugin submit`。
