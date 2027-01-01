---
name: dev-kit
description: Exact, offline developer utilities from the Dev Kit plugin (tools dev-kit_json_check, dev-kit_regex_test, dev-kit_jwt_decode, dev-kit_hash, dev-kit_encode, dev-kit_cron_explain, dev-kit_time_convert, dev-kit_color_convert). Use them whenever a task involves validating or formatting JSON, testing a regex, decoding a JWT, computing a hash or HMAC, Base64 / URL / HTML / Unicode encoding, explaining a cron schedule, converting a Unix timestamp or date between time zones, or converting colors and checking WCAG contrast — instead of working it out in your head.
---

# Dev Kit tools

These tools compute answers that language models routinely get subtly wrong when they do them "by eye":
hashes, Base64, epoch timestamps, cron schedules, regex matches, JSON error positions and contrast ratios.
They run locally inside Mira (no network, nothing is stored), finish in milliseconds and return compact JSON.
**Prefer calling a tool over guessing** — a wrong hash, an off-by-one-hour timestamp or a regex that matches
too much is worse than a one-second tool call. Show the user the tool's result, not a re-derivation.

The tool names below are short; your client shows them as `dev-kit_<name>` (Claude: `mcp__mira-plugins__dev-kit_<name>`).

| When you are about to… | Call | Notes |
|---|---|---|
| say whether JSON is valid, find why it fails to parse, pretty-print / minify / sort keys, or compare two JSON payloads | `json_check` | Gives line:column and a Chinese + English reason, the broken line with a caret, duplicate keys and integers > 2^53. `compare_with` gives a diff by JSON path. |
| write, fix or explain a regular expression, or predict what it matches / replaces | `regex_test` | Test it on real sample lines (include a line that must NOT match). JS semantics. If it returns `redos_risk`, rewrite the pattern instead of shipping it. |
| read a JWT / Bearer token, or debug "token expired / not yet valid" | `jwt_decode` | Decodes only; never claims a signature is valid. Pass the user's timezone. |
| give an MD5 / SHA-1 / SHA-256 / SHA-384 / SHA-512 or HMAC value, or check a checksum | `hash` | Never recall or invent a digest. Use `input_encoding: "hex"` for raw bytes. |
| Base64 / base64url / URL-encode / HTML-escape / \uXXXX-escape / JSON-string-escape / hex, either way | `encode` | Base64 decode reports non-UTF-8 bytes as hex. |
| write or review a crontab line, GitHub Actions / GitLab / Kubernetes CronJob schedule, Spring `@Scheduled` or Quartz trigger | `cron_explain` | Returns a Chinese and English description plus the next run times; read its `warnings` (day-OR-weekday rule, seconds field, impossible dates, DST). |
| turn an epoch number from a log or API into a date, a date into an epoch, or say what time it is somewhere | `time_convert` | Unit (s/ms/µs/ns) is guessed from the digits; a date without a zone is read in `timezone`. |
| convert HEX ↔ RGB ↔ HSL ↔ OKLCH, or judge whether text/background colors are accessible | `color_convert` | With `background` it returns the WCAG ratio, AA/AAA passes and a same-hue fix that reaches AA. |

## Good habits

- Pass the user's IANA timezone (for example `Asia/Shanghai`) to `cron_explain`, `time_convert` and `jwt_decode`
  when you know it; otherwise the computer's own zone is used and the result says which zone that was.
- When writing a regex for someone, run `regex_test` with a few positive and negative samples and mention the result.
- For a cron schedule you propose, quote `description_zh` / `description_en` and the first few `next` times so the
  user can confirm it means what they want.
- Reasons come in Chinese (`reason`) and English (`reason_en`); answer in the user's language.
- The person can do the same things by hand in the **Dev Kit / 开发小工具** page (apps list or ⌘K): JSON, text diff,
  regex, timestamps, cron, encode/decode, hashes and colors.
