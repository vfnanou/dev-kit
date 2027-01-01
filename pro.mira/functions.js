'use strict';

/*
 * dev-kit agent tools. Pure computation: no network, no storage, no files.
 * CORE below is the same code the Dev Kit page runs (inlined at build time),
 * so a tool and the page always give the same answer.
 */

/* ==========================================================================
 * Core: pure helpers (no DOM, no space SDK)
 * ========================================================================== */
const CORE = (function () {
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function pad3(n) { return n < 10 ? '00' + n : n < 100 ? '0' + n : String(n); }
  function lineCol(src, pos) {
    let line = 1, col = 1;
    for (let k = 0; k < pos && k < src.length; k++) {
      if (src[k] === '\n') { line++; col = 1; } else col++;
    }
    return { line: line, col: col };
  }

  /* ---------- messages shared by the page and the agent tools ---------- */
  const JSON_ERR = {
    eof: ['内容意外结束（缺少右括号或引号？）', 'unexpected end of input (missing a bracket or quote?)'],
    token: ['无法识别的词（只允许 true / false / null）', 'unknown word (only true / false / null are allowed)'],
    number: ['数字格式不对', 'invalid number'],
    leadingZero: ['数字不能以 0 开头', 'numbers cannot have leading zeros'],
    unterminated: ['字符串没有结束（缺少右引号，或字符串里有换行）', 'unterminated string (missing quote, or a raw line break inside)'],
    uescape: ['\\u 后面要跟 4 位十六进制', '\\u must be followed by 4 hex digits'],
    escape: ['无效的转义字符', 'invalid escape'],
    ctrl: ['字符串里有未转义的控制字符（如 Tab）', 'unescaped control character in a string (e.g. a tab)'],
    trailingComma: ['多余的逗号（JSON 不允许尾随逗号）', 'trailing comma (JSON does not allow it)'],
    singleQuote: ['JSON 只能用双引号', 'JSON strings and keys need double quotes'],
    comment: ['JSON 不支持注释', 'JSON does not allow comments'],
    propName: ['这里应是用双引号括起的键名', 'expected a property name in double quotes'],
    colon: ['键名后面缺少冒号 :', "expected ':' after the property name"],
    commaObj: ['缺少逗号 , 或右花括号 }', "expected ',' or '}'"],
    commaArr: ['缺少逗号 , 或右方括号 ]', "expected ',' or ']'"],
    char: ['意外的字符', 'unexpected character'],
    trailing: ['JSON 值结束后还有多余内容', 'extra content after the JSON value'],
    bom: ['开头有 BOM（\\uFEFF），请去掉', 'starts with a BOM (\\uFEFF) — remove it']
  };
  // → [zh, en] for a scanJson / jsonTryParse error
  function jsonErrText(err) {
    const m = JSON_ERR[err.code];
    let zh = m ? m[0] : String(err.message || ''), en = m ? m[1] : String(err.message || '');
    if ((err.code === 'char' || err.code === 'token') && err.ch) { zh += ' ' + JSON.stringify(err.ch); en += ' ' + JSON.stringify(err.ch); }
    return [zh, en];
  }
  // The broken line (cut to ~120 chars around the column) and a caret line under the column.
  function errContext(src, line, col) {
    const lines = String(src).split('\n');
    const text = (lines[line - 1] || '').replace(/\r$/, '');
    if (!text) return null;
    const ci = col - 1;
    const start = text.length > 120 ? Math.max(0, ci - 60) : 0;
    const seg = text.slice(start, start + 120).replace(/\t/g, ' ');
    const lead = start > 0 ? '…' : '';
    return { text: lead + seg + (start + 120 < text.length ? '…' : ''), caret: ' '.repeat(Math.max(0, ci - start + lead.length)) + '^' };
  }
  const RE_ERR = [
    [/Unterminated group/i, '括号 ( 没有闭合'],
    [/Unmatched '\)'/i, '多了一个右括号 )'],
    [/Nothing to repeat/i, '量词（* + ? {n}）前面没有可重复的内容'],
    [/Lone quantifier brackets/i, '花括号 { } 不成对（要匹配字面量请写 \\{ \\}）'],
    [/Incomplete quantifier/i, '量词 {n,m} 没写完整'],
    [/numbers out of order/i, '量词 {n,m} 里 n 大于 m'],
    [/Unterminated character class/i, '字符组 [ 没有闭合'],
    [/Range out of order/i, '字符组里的范围起点大于终点（如 [z-a]）'],
    [/Invalid (regular expression )?flags|Invalid flags/i, '标志不合法（只能是 d g i m s u v y，且不重复，u 与 v 互斥）'],
    [/Invalid capture group name/i, '命名组的名字不合法'],
    [/Duplicate capture group name/i, '命名组重名'],
    [/Invalid named (capture )?reference/i, '反向引用了不存在的命名组'],
    [/Invalid property name/i, '\\p{…} 里的 Unicode 属性名不存在'],
    [/Invalid Unicode escape|Invalid unicode escape/i, 'Unicode 转义写法不对'],
    [/Invalid escape/i, '无效的转义（u / v 模式下不允许多余的 \\）'],
    [/Invalid group/i, '分组写法不对（如 (? 后面字符不对）'],
    [/Invalid class escape|Invalid character class/i, '字符组里的转义或写法不对'],
    [/Invalid decimal escape/i, '无效的数字转义'],
    [/\\ at end of pattern/i, '正则以单独的 \\ 结尾'],
    [/Invalid regular expression/i, '正则语法错误']
  ];
  function reErrZh(msg) {
    for (const r of RE_ERR) if (r[0].test(msg)) return r[1];
    return '正则语法错误';
  }

  /* ---------- JSON ---------- */
  // One pass over a JSON text. Finds where it breaks ({ code, pos, line, col, ch }),
  // and on valid text also the duplicate keys and the integers JSON.parse rounds.
  function scanJson(src) {
    let i = 0;
    const n = src.length;
    const dups = [];
    const bigs = [];
    function fail(code, at) {
      const e = new Error(code);
      e.code = code;
      e.pos = at === undefined ? i : at;
      throw e;
    }
    function ws() {
      while (i < n && (src[i] === ' ' || src[i] === '\t' || src[i] === '\n' || src[i] === '\r')) i++;
    }
    function lit(word) {
      for (let k = 0; k < word.length; k++) {
        if (src[i + k] !== word[k]) fail(i + k >= n ? 'eof' : 'token', i + k);
      }
      i += word.length;
    }
    function digit(c) { return c >= '0' && c <= '9'; }
    function num() {
      const start = i;
      let isInt = true;
      if (src[i] === '-') i++;
      if (!digit(src[i])) fail(i >= n ? 'eof' : 'number');
      if (src[i] === '0') { i++; if (digit(src[i])) fail('leadingZero'); }
      else while (i < n && digit(src[i])) i++;
      if (src[i] === '.') {
        isInt = false;
        i++;
        if (!digit(src[i])) fail(i >= n ? 'eof' : 'number');
        while (i < n && digit(src[i])) i++;
      }
      if (src[i] === 'e' || src[i] === 'E') {
        isInt = false;
        i++;
        if (src[i] === '+' || src[i] === '-') i++;
        if (!digit(src[i])) fail(i >= n ? 'eof' : 'number');
        while (i < n && digit(src[i])) i++;
      }
      if (isInt && i - start > 15) {
        const tok = src.slice(start, i);
        if (!Number.isSafeInteger(Number(tok))) bigs.push({ tok: tok, pos: start, as: String(Number(tok)) });
      }
    }
    function str() {
      const start = i;
      i++;
      while (i < n) {
        const ch = src[i];
        if (ch === '"') { i++; return src.slice(start, i); }
        if (ch === '\\') {
          i++;
          const e = src[i];
          if (e === undefined) fail('unterminated', start);
          if ('"\\/bfnrt'.indexOf(e) >= 0) { i++; continue; }
          if (e === 'u') {
            for (let k = 1; k <= 4; k++) if (!/[0-9a-fA-F]/.test(src[i + k] || '')) fail('uescape', i + k);
            i += 5;
            continue;
          }
          fail('escape');
        }
        if (ch === '\n') fail('unterminated', start);
        if (ch.charCodeAt(0) < 0x20) fail('ctrl');
        i++;
      }
      fail('unterminated', start);
    }
    function obj() {
      i++;
      ws();
      if (src[i] === '}') { i++; return; }
      const seen = new Set();
      for (;;) {
        ws();
        if (src[i] !== '"') {
          if (i >= n) fail('eof');
          if (src[i] === '}') fail('trailingComma');
          if (src[i] === "'") fail('singleQuote');
          if (src[i] === '/') fail('comment');
          fail('propName');
        }
        const kpos = i;
        const raw = str();
        let key;
        try { key = JSON.parse(raw); } catch (e) { key = raw; }
        if (seen.has(key)) dups.push({ key: key, pos: kpos });
        else seen.add(key);
        ws();
        if (src[i] !== ':') fail(i >= n ? 'eof' : 'colon');
        i++;
        val();
        ws();
        if (src[i] === ',') { i++; continue; }
        if (src[i] === '}') { i++; return; }
        if (i >= n) fail('eof');
        if (src[i] === '/') fail('comment');
        fail('commaObj');
      }
    }
    function arr() {
      i++;
      ws();
      if (src[i] === ']') { i++; return; }
      for (;;) {
        ws();
        if (src[i] === ']') fail('trailingComma');
        val();
        ws();
        if (src[i] === ',') { i++; continue; }
        if (src[i] === ']') { i++; return; }
        if (i >= n) fail('eof');
        if (src[i] === '/') fail('comment');
        fail('commaArr');
      }
    }
    function val() {
      ws();
      if (i >= n) fail('eof');
      const ch = src[i];
      if (ch === '{') return obj();
      if (ch === '[') return arr();
      if (ch === '"') { str(); return; }
      if (ch === 't') return lit('true');
      if (ch === 'f') return lit('false');
      if (ch === 'n') return lit('null');
      if (ch === '-' || digit(ch)) return num();
      if (ch === "'") fail('singleQuote');
      if (ch === '/') fail('comment');
      fail('char');
    }
    function locate(list) {
      return list.map(function (d) { const lc = lineCol(src, d.pos); d.line = lc.line; d.col = lc.col; return d; });
    }
    try {
      if (src.charCodeAt(0) === 0xFEFF) fail('bom', 0);
      val();
      ws();
      if (i < n) fail('trailing');
      return { error: null, dups: locate(dups.slice(0, 50)), dupCount: dups.length, bigs: locate(bigs.slice(0, 50)), bigCount: bigs.length };
    } catch (e) {
      let pos = typeof e.pos === 'number' ? e.pos : 0;
      if (pos > n) pos = n;
      const lc = lineCol(src, pos);
      return { error: { code: e.code || 'char', message: e.message, pos: pos, line: lc.line, col: lc.col, ch: src[pos] }, dups: [], bigs: [] };
    }
  }

  function jsonTryParse(text) {
    const src = String(text == null ? '' : text);
    let value, parseErr = null;
    try { value = JSON.parse(src); } catch (e) { parseErr = e; }
    const scan = scanJson(src);
    if (!parseErr) return { ok: true, value: value, dups: scan.dups, dupCount: scan.dupCount || 0, bigs: scan.bigs, bigCount: scan.bigCount || 0 };
    if (scan.error) return { ok: false, error: scan.error };
    // The scanner found nothing: fall back to the engine's own words.
    const msg = String(parseErr && parseErr.message ? parseErr.message : parseErr);
    const m = /position (\d+)/.exec(msg);
    const pos = m ? Number(m[1]) : src.length;
    const lc = lineCol(src, pos);
    return { ok: false, error: { code: 'engine', message: msg, pos: pos, line: lc.line, col: lc.col, ch: src[pos] } };
  }

  function jsonPretty(v, indent) {
    const ind = indent === 'tab' ? '\t' : indent === 4 || indent === '4' ? 4 : 2;
    return JSON.stringify(v, null, ind);
  }
  function jsonMinify(v) { return JSON.stringify(v); }

  function jsonSortDeep(v) {
    if (Array.isArray(v)) return v.map(jsonSortDeep);
    if (v && typeof v === 'object') {
      const out = {};
      for (const k of Object.keys(v).sort()) out[k] = jsonSortDeep(v[k]);
      return out;
    }
    return v;
  }

  function typeOf(v) {
    if (v === null) return 'null';
    if (Array.isArray(v)) return 'array';
    return typeof v;
  }

  // Nesting depth counts containers: {} and [] are 1, {"a":{"b":1}} is 2.
  function depthOf(v) {
    let max = 0;
    const stack = [[v, 1]];
    while (stack.length) {
      const it = stack.pop();
      const x = it[0], d = it[1];
      if (x && typeof x === 'object') {
        if (d > max) max = d;
        const vals = Array.isArray(x) ? x : Object.keys(x).map(function (k) { return x[k]; });
        for (const c of vals) if (c && typeof c === 'object') stack.push([c, d + 1]);
      }
    }
    return max;
  }

  function summarize(v) {
    const t = typeOf(v);
    if (t === 'object') return { type: 'object', count: Object.keys(v).length, depth: depthOf(v) };
    if (t === 'array') return { type: 'array', count: v.length, depth: depthOf(v) };
    if (t === 'string') return { type: 'string', count: v.length };
    return { type: t };
  }

  // A parsed string that is itself a JSON object/array ("double-encoded" JSON).
  function innerJson(v) {
    if (typeof v !== 'string') return null;
    const s = v.trim();
    if (!(s[0] === '{' && s[s.length - 1] === '}') && !(s[0] === '[' && s[s.length - 1] === ']')) return null;
    try { return { value: JSON.parse(s) }; } catch (e) { return null; }
  }

  function isIdent(k) { return /^[A-Za-z_$][\w$]*$/.test(k); }
  function pathKey(path, k) { return path + (isIdent(k) ? '.' + k : '[' + JSON.stringify(k) + ']'); }

  // Structural diff of two parsed JSON values. ops: add | remove | change.
  function jsonDiff(a, b) {
    const out = [];
    const has = Object.prototype.hasOwnProperty;
    (function walk(x, y, path) {
      if (x === y) return;
      const tx = typeOf(x), ty = typeOf(y);
      if (tx === 'object' && ty === 'object') {
        for (const k of Object.keys(x)) {
          const p = pathKey(path, k);
          if (!has.call(y, k)) out.push({ path: p, kind: 'remove', a: x[k] });
          else walk(x[k], y[k], p);
        }
        for (const k of Object.keys(y)) if (!has.call(x, k)) out.push({ path: pathKey(path, k), kind: 'add', b: y[k] });
        return;
      }
      if (tx === 'array' && ty === 'array') {
        const n = Math.max(x.length, y.length);
        for (let i = 0; i < n; i++) {
          const p = path + '[' + i + ']';
          if (i >= x.length) out.push({ path: p, kind: 'add', b: y[i] });
          else if (i >= y.length) out.push({ path: p, kind: 'remove', a: x[i] });
          else walk(x[i], y[i], p);
        }
        return;
      }
      out.push({ path: path, kind: 'change', a: x, b: y });
    })(a, b, '$');
    return out;
  }

  function shortVal(v, max) {
    let s;
    try { s = JSON.stringify(v); } catch (e) { s = String(v); }
    if (s === undefined) s = 'undefined';
    max = max || 70;
    return s.length > max ? s.slice(0, max - 1) + '…' : s;
  }

  function diffReport(ops) {
    return ops.map(function (op) {
      if (op.kind === 'add') return '+ ' + op.path + ' = ' + shortVal(op.b, 200);
      if (op.kind === 'remove') return '- ' + op.path + ' = ' + shortVal(op.a, 200);
      return '~ ' + op.path + ': ' + shortVal(op.a, 100) + ' -> ' + shortVal(op.b, 100);
    }).join('\n');
  }

  /* ---------- Regex ---------- */
  // "/abc/gi" typed or pasted as a whole literal → { pattern, flags }
  function parseRegexLiteral(s) {
    const m = /^\/([\s\S]+)\/([a-z]*)$/.exec(String(s || ''));
    if (!m) return null;
    if (!/^[dgimsuvy]*$/.test(m[2])) return null;
    return { pattern: m[1], flags: m[2] };
  }

  // Where to resume after an empty match: one code point on for u/v, one unit otherwise
  // (the spec's AdvanceStringIndex, which matchAll and replace use too).
  function advanceIndex(s, i, unicode) {
    if (!unicode || i + 1 >= s.length) return i + 1;
    const c = s.charCodeAt(i);
    if (c >= 0xD800 && c <= 0xDBFF) {
      const d = s.charCodeAt(i + 1);
      if (d >= 0xDC00 && d <= 0xDFFF) return i + 2;
    }
    return i + 1;
  }

  function errMsg(e) { return String(e && e.message ? e.message : e); }

  // Static check for catastrophic backtracking (ReDoS): a group that holds an unbounded quantifier
  // and is itself repeated — (a+)+, (\w*\s?)*, (.*,){20} … — can take exponential time on a
  // near-miss. JS RegExp cannot be interrupted, so such patterns are only run on request.
  // A group that starts with a separator none of its repeated parts can match, like (?:\.[\w-]+)+,
  // backtracks only linearly and is left alone.
  // → null, or { at, end, snippet } of the repeated group.
  function reRisk(pattern, flags) {
    const p = String(pattern == null ? '' : pattern);
    const fl = /i/.test(flags || '') ? 'i' : '';
    const n = p.length;
    const stack = [];
    let i = 0;
    let last = null; // what a quantifier right here would repeat: { start, end, atoms, group, sep }
    function readQuant(j) {
      const c = p[j];
      if (c === '*' || c === '+') return { len: 1, min: c === '+' ? 1 : 0, max: Infinity };
      if (c === '?') return { len: 1, min: 0, max: 1 };
      if (c === '{') {
        const m = /^\{(\d+)(,(\d*))?\}/.exec(p.slice(j, j + 24));
        if (!m) return null;
        const lo = Number(m[1]);
        const hi = m[2] === undefined ? lo : m[3] === '' ? Infinity : Number(m[3]);
        return { len: m[0].length, min: lo, max: hi };
      }
      return null;
    }
    // Could this atom (source text) match the character ch?
    function atomHits(src, ch) {
      if (src === '.') return ch !== '\n';
      try { return new RegExp('^(?:' + src + ')$', fl).test(ch); } catch (e) { return true; }
    }
    function top() { return stack.length ? stack[stack.length - 1] : null; }
    function note(tok) { // a token is appended to the innermost group
      const fr = top();
      if (fr && fr.count === 0) fr.first = tok;
      if (fr) fr.count++;
    }
    while (i < n) {
      const c = p[i];
      if (c === '\\') {
        const st = i;
        const e = p[i + 1];
        let len = 2;
        if (e === 'u' && p[i + 2] === '{') { const k = p.indexOf('}', i); len = k < 0 ? 2 : k - i + 1; }
        else if (e === 'u') len = 6;
        else if (e === 'x') len = 4;
        else if ((e === 'p' || e === 'P') && p[i + 2] === '{') { const k = p.indexOf('}', i); len = k < 0 ? 2 : k - i + 1; }
        else if (e === 'k' && p[i + 2] === '<') { const k = p.indexOf('>', i); len = k < 0 ? 2 : k - i + 1; }
        const src = p.slice(st, st + len);
        const sep = /^\\[^\w\s]$/.test(src) ? src[1] : null;
        last = { start: st, end: st + len, src: src, atoms: [], group: false, sep: sep };
        note(last);
        i += len;
        continue;
      }
      if (c === '[') {
        const st = i;
        i++;
        if (p[i] === '^') i++;
        if (p[i] === ']') i++;
        let depth = 1; // v-flag classes may nest
        while (i < n && depth) {
          if (p[i] === '\\') { i += 2; continue; }
          if (p[i] === '[') depth++;
          else if (p[i] === ']') depth--;
          i++;
        }
        last = { start: st, end: i, src: p.slice(st, i), atoms: [], group: false, sep: null };
        note(last);
        continue;
      }
      if (c === '(') {
        const fr = { start: i, atoms: [], count: 0, first: null, alt: false };
        i++;
        if (p[i] === '?') { // (?: (?= (?! (?<= (?<! (?<name>
          i++;
          if (p[i] === '<' && p[i + 1] !== '=' && p[i + 1] !== '!') { const e = p.indexOf('>', i); i = e < 0 ? n : e + 1; }
          else if (p[i] === '<') { i += 2; fr.look = true; }
          else { if (p[i] === '=' || p[i] === '!') fr.look = true; i++; }
        }
        stack.push(fr);
        last = null;
        continue;
      }
      if (c === ')') {
        const fr = stack.pop() || { start: 0, atoms: [], first: null };
        i++;
        const f = fr.first;
        const sep = !fr.alt && f && f.sep && !f.optional ? f.sep : null;
        last = { start: fr.start, end: i, src: p.slice(fr.start, i), atoms: fr.atoms, group: true, sep: sep, look: fr.look };
        note(last);
        const up = top();
        if (up) for (const a of fr.atoms) up.atoms.push(a);
        continue;
      }
      if (c === '|') { const fr = top(); if (fr) fr.alt = true; last = null; i++; continue; }
      const q = readQuant(i);
      if (q && last) {
        let j = i + q.len;
        if (p[j] === '?') j++; // lazy makes no difference to the worst case
        if (q.min === 0) last.optional = true;
        if (last.group && last.atoms.length && (q.max === Infinity || q.max >= 5)) {
          const safe = last.sep && last.atoms.every(function (a) { return !atomHits(a, last.sep); });
          if (!safe) return { at: last.start, end: j, snippet: p.slice(last.start, Math.min(j, last.start + 60)) };
        }
        if ((q.max === Infinity || q.max >= 10) && top()) top().atoms.push(last.group ? last.src : last.src);
        last = null;
        i = j;
        continue;
      }
      if (c === '^' || c === '$') { last = null; i++; continue; }
      const sep = /[^\w\s.]/.test(c) ? c : null;
      last = { start: i, end: i + 1, src: c === '.' ? '.' : c.replace(/[{}()[\]*+?^$|\\/]/g, '\\$&'), atoms: [], group: false, sep: sep };
      note(last);
      i++;
    }
    return null;
  }

  function now() { return Date.now(); }

  // All matches of pattern/flags in text. max: at most this many (default 1000); budgetMs: stop
  // looking once this much time has gone (checked between matches) and say timedOut.
  function reFindAll(pattern, flags, text, max, budgetMs) {
    const src = String(text == null ? '' : text);
    const fl = String(flags == null ? '' : flags);
    let re;
    try {
      new RegExp(pattern, fl); // validate the flags exactly as typed (e.g. "gg", "uv")
      re = new RegExp(pattern, fl.indexOf('g') >= 0 ? fl : fl + 'g');
    } catch (e) {
      return { ok: false, error: errMsg(e) };
    }
    const unicode = fl.indexOf('u') >= 0 || fl.indexOf('v') >= 0;
    const limit = max || 1000;
    const matches = [];
    const t0 = budgetMs ? now() : 0;
    let truncated = false, timedOut = false;
    let m;
    while ((m = re.exec(src)) !== null) {
      const item = {
        index: m.index,
        end: m.index + m[0].length,
        text: m[0],
        groups: m.slice(1).map(function (g) { return g === undefined ? null : g; }),
        named: m.groups ? Object.keys(m.groups).map(function (k) { return [k, m.groups[k] === undefined ? null : m.groups[k]]; }) : null,
        indices: m.indices ? Array.prototype.map.call(m.indices, function (p) { return p ? [p[0], p[1]] : null; }) : null
      };
      matches.push(item);
      if (m[0] === '') re.lastIndex = advanceIndex(src, re.lastIndex, unicode);
      if (matches.length >= limit) { truncated = re.exec(src) !== null; break; }
      if (budgetMs && now() - t0 > budgetMs) { timedOut = true; truncated = true; break; }
    }
    return { ok: true, matches: matches, truncated: truncated, timedOut: timedOut, global: fl.indexOf('g') >= 0 };
  }

  function reReplace(pattern, flags, text, repl) {
    const src = String(text == null ? '' : text);
    const fl = String(flags == null ? '' : flags);
    try {
      const re = new RegExp(pattern, fl);
      return { ok: true, result: src.replace(re, String(repl == null ? '' : repl)) };
    } catch (e) {
      return { ok: false, error: errMsg(e) };
    }
  }

  // Text cut into segments for highlighting: [{ text, hit, n }] and { zw: true } for empty matches.
  function reHighlight(text, matches, limit) {
    const segs = [];
    let pos = 0, used = 0;
    const lim = limit || 400;
    for (const m of matches) {
      if (used >= lim) break;
      if (m.index < pos) continue;
      if (m.index > pos) segs.push({ text: text.slice(pos, m.index), hit: false });
      if (!m.text) segs.push({ zw: true });
      else segs.push({ text: m.text, hit: true, n: used });
      pos = m.index + m.text.length;
      used++;
    }
    if (pos < text.length) segs.push({ text: text.slice(pos), hit: false });
    return segs;
  }

  /* ---------- bytes, Base64, URL, JWT ---------- */
  // UTF-8 without relying on the host: Mira's function sandbox has a TextEncoder, but its
  // TextDecoder never rejects bad bytes, and pages may run where neither exists.
  function utf8(text) {
    const s = String(text == null ? '' : text);
    if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(s);
    const out = [];
    for (let i = 0; i < s.length; i++) {
      let c = s.charCodeAt(i);
      if (c >= 0xD800 && c <= 0xDBFF && i + 1 < s.length) {
        const d = s.charCodeAt(i + 1);
        if (d >= 0xDC00 && d <= 0xDFFF) { c = 0x10000 + ((c - 0xD800) << 10) + (d - 0xDC00); i++; }
        else c = 0xFFFD;
      } else if (c >= 0xD800 && c <= 0xDFFF) c = 0xFFFD;
      if (c < 0x80) out.push(c);
      else if (c < 0x800) out.push(0xC0 | (c >> 6), 0x80 | (c & 63));
      else if (c < 0x10000) out.push(0xE0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
      else out.push(0xF0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    }
    return Uint8Array.from(out);
  }
  function bytesToBin(bytes) {
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return bin;
  }
  const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  function bytesToB64(bytes, urlSafe) {
    let b = '';
    const n = bytes.length;
    for (let i = 0; i < n; i += 3) {
      const x = (bytes[i] << 16) | ((i + 1 < n ? bytes[i + 1] : 0) << 8) | (i + 2 < n ? bytes[i + 2] : 0);
      b += B64[x >> 18] + B64[(x >> 12) & 63] + (i + 1 < n ? B64[(x >> 6) & 63] : '=') + (i + 2 < n ? B64[x & 63] : '=');
    }
    return urlSafe ? b.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '') : b;
  }
  function bytesToHex(bytes) {
    let s = '';
    for (let i = 0; i < bytes.length; i++) s += (bytes[i] < 16 ? '0' : '') + bytes[i].toString(16);
    return s;
  }
  // "de ad be ef", "0xDEADBEEF", "deadbeef" → Uint8Array (null when not hex)
  function hexToBytes(s) {
    const h = String(s == null ? '' : s).replace(/0x/gi, '').replace(/[\s:,-]+/g, '');
    if (h.length % 2 || /[^0-9a-f]/i.test(h)) return null;
    const out = new Uint8Array(h.length / 2);
    for (let i = 0; i < out.length; i++) out[i] = parseInt(h.substr(i * 2, 2), 16);
    return out;
  }
  // Standard or URL-safe Base64, padding optional, whitespace ignored → Uint8Array (null when invalid)
  function b64ToBytes(s) {
    let b = String(s == null ? '' : s).replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/');
    if (!/^[A-Za-z0-9+/]*={0,2}$/.test(b)) return null;
    b = b.replace(/=+$/, '');
    if (b.length % 4 === 1) return null;
    const out = new Uint8Array(Math.floor(b.length * 3 / 4));
    let o = 0;
    for (let i = 0; i < b.length; i += 4) {
      const x = (B64.indexOf(b[i]) << 18) | (B64.indexOf(b[i + 1]) << 12) |
        ((i + 2 < b.length ? B64.indexOf(b[i + 2]) : 0) << 6) | (i + 3 < b.length ? B64.indexOf(b[i + 3]) : 0);
      out[o++] = x >> 16;
      if (i + 2 < b.length) out[o++] = (x >> 8) & 255;
      if (i + 3 < b.length) out[o++] = x & 255;
    }
    return out;
  }
  // Strict UTF-8 → { ok, text } ({ ok: false } on any malformed sequence)
  function decodeUtf8(bytes) {
    const n = bytes.length;
    let out = '', chunk = [];
    for (let i = 0; i < n;) {
      const c = bytes[i++];
      let cp;
      if (c < 0x80) cp = c;
      else {
        const need = c >= 0xC2 && c < 0xE0 ? 1 : c >= 0xE0 && c < 0xF0 ? 2 : c >= 0xF0 && c < 0xF5 ? 3 : -1;
        if (need < 0 || i + need > n) return { ok: false };
        cp = c & (0x3F >> need);
        for (let k = 0; k < need; k++) {
          const d = bytes[i++];
          if ((d & 0xC0) !== 0x80) return { ok: false };
          cp = (cp << 6) | (d & 63);
        }
        if ((need === 2 && (cp < 0x800 || (cp >= 0xD800 && cp <= 0xDFFF))) || (need === 3 && (cp < 0x10000 || cp > 0x10FFFF))) return { ok: false };
      }
      chunk.push(cp);
      if (chunk.length >= 4096) { out += String.fromCodePoint.apply(null, chunk); chunk = []; }
    }
    if (chunk.length) out += String.fromCodePoint.apply(null, chunk);
    return { ok: true, text: out };
  }

  function b64Encode(text, urlSafe) { return bytesToB64(utf8(text), urlSafe); }

  // → { ok, text } | { ok, binary: true, hex, size } | { ok: false }
  function b64Decode(b64) {
    const s = String(b64 == null ? '' : b64);
    if (!s.trim()) return { ok: true, text: '', size: 0 };
    const bytes = b64ToBytes(s);
    if (!bytes) return { ok: false, error: 'invalid' };
    const t = decodeUtf8(bytes);
    if (t.ok) return { ok: true, text: t.text, size: bytes.length };
    const shown = bytes.subarray(0, 4096);
    const hex = bytesToHex(shown).replace(/(..)/g, '$1 ').replace(/((?:.. ){16})/g, '$1\n').trim();
    return { ok: true, binary: true, hex: hex, size: bytes.length, cut: bytes.length > shown.length };
  }

  function urlEncode(text, mode) {
    const s = String(text == null ? '' : text);
    try { return { ok: true, text: mode === 'uri' ? encodeURI(s) : encodeURIComponent(s) }; }
    catch (e) { return { ok: false, error: 'surrogate' }; }
  }
  function urlDecode(text, plusIsSpace, mode) {
    let s = String(text == null ? '' : text);
    if (plusIsSpace) s = s.replace(/\+/g, ' ');
    try { return { ok: true, text: mode === 'uri' ? decodeURI(s) : decodeURIComponent(s) }; }
    catch (e) { return { ok: false, error: 'escape' }; }
  }

  // A full URL, or a bare query string ("a=1&b=2", "?a=1") → parts + params
  function parseUrl(text) {
    const s = String(text == null ? '' : text).trim();
    if (!s) return { ok: false, error: 'empty' };
    let u = null;
    try { u = new URL(s); } catch (e) {
      if (/^[\w.-]+\.[a-z]{2,}(?::\d+)?(?:[/?#]|$)/i.test(s)) { try { u = new URL('https://' + s); } catch (e2) { u = null; } }
    }
    if (u && u.protocol && u.host !== undefined && (u.host || /^(file|data|mailto|about|blob):$/.test(u.protocol) || u.pathname)) {
      const params = [];
      u.searchParams.forEach(function (v, k) { params.push([k, v]); });
      return {
        ok: true, isUrl: true,
        parts: {
          protocol: u.protocol, username: u.username, password: u.password, host: u.hostname, port: u.port,
          pathname: u.pathname, search: u.search, hash: u.hash, origin: u.origin === 'null' ? '' : u.origin
        },
        params: params
      };
    }
    if (/[=&]/.test(s) && !/\s/.test(s)) {
      const q = s.replace(/^[^?]*\?/, '').replace(/#.*$/, '');
      const params = [];
      new URLSearchParams(q).forEach(function (v, k) { params.push([k, v]); });
      return { ok: true, isUrl: false, parts: null, params: params };
    }
    return { ok: false, error: 'invalid' };
  }

  function paramsToObject(params) {
    const o = {};
    for (const p of params) {
      if (Object.prototype.hasOwnProperty.call(o, p[0])) {
        if (!Array.isArray(o[p[0]])) o[p[0]] = [o[p[0]]];
        o[p[0]].push(p[1]);
      } else o[p[0]] = p[1];
    }
    return o;
  }

  // header.payload.signature, each base64url (no padding needed); "Bearer " prefix ignored.
  function jwtDecode(token) {
    const s = String(token == null ? '' : token).trim().replace(/^Bearer\s+/i, '').replace(/\s+/g, '');
    const parts = s.split('.');
    if (parts.length === 5) return { ok: false, error: 'jwe' };
    if (parts.length !== 3 || !parts[0] || !parts[1]) return { ok: false, error: 'shape' };
    const hb = b64ToBytes(parts[0]), pb = b64ToBytes(parts[1]);
    if (!hb || !pb) return { ok: false, error: 'base64' };
    const ht = decodeUtf8(hb), pt = decodeUtf8(pb);
    if (!ht.ok || !pt.ok) return { ok: false, error: 'utf8' };
    let header, payload;
    try { header = JSON.parse(ht.text); payload = JSON.parse(pt.text); } catch (e) { return { ok: false, error: 'json' }; }
    const sb = parts[2] ? b64ToBytes(parts[2]) : new Uint8Array(0);
    return { ok: true, header: header, payload: payload, sigBytes: sb ? sb.length : -1 };
  }

  /* ---------- Timestamps & dates ---------- */
  const MAX_MS = 8.64e15;
  function fmtYear(y) { return y < 0 ? '-' + String(-y).padStart(6, '0') : y > 9999 ? '+' + String(y).padStart(6, '0') : String(y).padStart(4, '0'); }
  function fmtLocal(ms, withMs) {
    const d = new Date(ms);
    return fmtYear(d.getFullYear()) + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + ' ' +
      pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds()) + (withMs ? '.' + pad3(d.getMilliseconds()) : '');
  }
  function fmtUTC(ms, withMs) {
    const d = new Date(ms);
    return fmtYear(d.getUTCFullYear()) + '-' + pad2(d.getUTCMonth() + 1) + '-' + pad2(d.getUTCDate()) + ' ' +
      pad2(d.getUTCHours()) + ':' + pad2(d.getUTCMinutes()) + ':' + pad2(d.getUTCSeconds()) + (withMs ? '.' + pad3(d.getUTCMilliseconds()) : '');
  }
  // ISO 8601 in UTC with milliseconds, like Date#toISOString (which some hosts localize)
  function isoUTC(ms) { return fmtUTC(ms, true).replace(' ', 'T') + 'Z'; }
  function fmtLocalInput(ms) {
    const d = new Date(ms);
    return String(d.getFullYear()).padStart(4, '0') + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()) + 'T' +
      pad2(d.getHours()) + ':' + pad2(d.getMinutes()) + ':' + pad2(d.getSeconds());
  }
  // "UTC+08:00" for the local zone at that instant (DST-aware)
  function fmtOffset(ms) {
    const off = -new Date(ms).getTimezoneOffset();
    const a = Math.abs(off);
    return 'UTC' + (off >= 0 ? '+' : '-') + pad2(Math.floor(a / 60)) + ':' + pad2(a % 60);
  }
  function weekday(ms, zh) {
    const d = new Date(ms).getDay();
    return zh ? '周' + '日一二三四五六'[d] : ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d];
  }

  const UNIT_DIV = { s: null, ms: 1, us: 1000, ns: 1000000 };

  // A number (s / ms / µs / ns, auto-detected by magnitude unless `unit` says) or a date string.
  // → { ok, ms, unit, frac?, note? } | { ok: false, error: 'empty' | 'range' | 'unrecognized' }
  function parseTsInput(raw, unit) {
    const orig = String(raw == null ? '' : raw).trim();
    if (!orig) return { ok: false, error: 'empty' };
    // digit grouping ("1,700,000,000", "1_700_000_000") only counts for a plain number
    const grouped = orig.replace(/[_,](?=\d)/g, '');
    const s = /^[-+]?[\d.]+$/.test(grouped) ? grouped : orig;
    const want = unit && unit !== 'auto' ? unit : null;
    if (/^[-+]?\d+$/.test(s)) {
      let big;
      try { big = BigInt(s); } catch (e) { return { ok: false, error: 'unrecognized' }; }
      const abs = big < 0n ? -big : big;
      const u = want || (abs < 100000000000n ? 's' : abs < 100000000000000n ? 'ms' : abs < 100000000000000000n ? 'us' : 'ns');
      let ms;
      if (u === 's') ms = Number(big) * 1000;
      else if (u === 'ms') ms = Number(big);
      else {
        const div = BigInt(UNIT_DIV[u]);
        const q = big / div, r = big % div;
        ms = Number(q) + Number(r) / UNIT_DIV[u];
      }
      if (!isFinite(ms) || Math.abs(ms) > MAX_MS) return { ok: false, error: 'range', unit: u };
      return { ok: true, ms: ms, unit: u, auto: !want };
    }
    if (/^[-+]?(\d+\.\d*|\.\d+)$/.test(s)) {
      const v = Number(s);
      const u = want || (Math.abs(v) < 1e11 ? 's' : Math.abs(v) < 1e14 ? 'ms' : Math.abs(v) < 1e17 ? 'us' : 'ns');
      const ms = u === 's' ? v * 1000 : u === 'ms' ? v : v / UNIT_DIV[u];
      if (!isFinite(ms) || Math.abs(ms) > MAX_MS) return { ok: false, error: 'range', unit: u };
      return { ok: true, ms: ms, unit: u, auto: !want };
    }
    const d = new Date(s);
    if (isNaN(d.getTime())) return { ok: false, error: 'unrecognized' };
    let note = null;
    if (/^\d{4}-\d{2}(-\d{2})?$/.test(s)) note = 'utcDate';
    else if (!/(Z|[+-]\d{2}:?\d{2}|GMT|UTC)\b/i.test(s) && !/[+-]\d{4}$/.test(s)) note = 'localTime';
    return { ok: true, ms: d.getTime(), unit: 'date', note: note };
  }

  // 'YYYY-MM-DDTHH:mm[:ss[.mmm]]' as local time (or UTC) → ms (NaN when unreadable)
  function fromLocalInput(s, asUtc) {
    const m = /^(\d{4,6})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?$/.exec(String(s || ''));
    if (!m) return NaN;
    const y = Number(m[1]), mo = Number(m[2]) - 1, da = Number(m[3]), h = Number(m[4]), mi = Number(m[5]), se = Number(m[6] || 0);
    const msec = m[7] ? Number(m[7].padEnd(3, '0')) : 0;
    let t;
    if (asUtc) {
      const d = new Date(0);
      d.setUTCFullYear(y, mo, da);
      d.setUTCHours(h, mi, se, msec);
      t = d.getTime();
    } else {
      const d = new Date(2000, 0, 1);
      d.setFullYear(y, mo, da);
      d.setHours(h, mi, se, msec);
      t = d.getTime();
    }
    return isNaN(t) ? NaN : t;
  }

  function relTime(ms, now, zh) {
    const diff = ms - now;
    const abs = Math.abs(diff);
    const future = diff > 0;
    const pick = function (n, uZh, uEn) {
      if (zh) return n + ' ' + uZh + (future ? '后' : '前');
      const u = uEn + (n === 1 ? '' : 's');
      return future ? 'in ' + n + ' ' + u : n + ' ' + u + ' ago';
    };
    if (abs < 1000) return zh ? '就是现在' : 'just now';
    if (abs < 60000) return pick(Math.floor(abs / 1000), '秒', 'second');
    if (abs < 3600000) return pick(Math.floor(abs / 60000), '分钟', 'minute');
    if (abs < 86400000) return pick(Math.floor(abs / 3600000), '小时', 'hour');
    if (abs < 86400000 * 30) return pick(Math.floor(abs / 86400000), '天', 'day');
    if (abs < 86400000 * 365) return pick(Math.floor(abs / (86400000 * 30.44)), '个月', 'month');
    const years = abs / (86400000 * 365.2425);
    const y = years >= 100 ? Math.round(years) : Math.floor(years * 10) / 10;
    return pick(y, '年', 'year');
  }

  /* ---------- text ---------- */
  function splitWords(s) {
    return String(s || '')
      .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
      .replace(/([A-Z]+)([A-Z][a-z])/g, '$1 $2')
      .split(/[\s_\-.\/\\:,;|]+/)
      .filter(Boolean);
  }
  function cap(w) { return w ? w.charAt(0).toUpperCase() + w.slice(1).toLowerCase() : w; }
  const CASES = {
    camel: function (w) { return w.map(function (x, i) { return i ? cap(x) : x.toLowerCase(); }).join(''); },
    pascal: function (w) { return w.map(cap).join(''); },
    snake: function (w) { return w.map(function (x) { return x.toLowerCase(); }).join('_'); },
    constant: function (w) { return w.map(function (x) { return x.toUpperCase(); }).join('_'); },
    kebab: function (w) { return w.map(function (x) { return x.toLowerCase(); }).join('-'); },
    dot: function (w) { return w.map(function (x) { return x.toLowerCase(); }).join('.'); },
    title: function (w) { return w.map(cap).join(' '); },
    sentence: function (w) { return w.map(function (x, i) { return i ? x.toLowerCase() : cap(x); }).join(' '); }
  };
  // Each line converted on its own, so a column of names converts as a column.
  function convertCase(text, kind) {
    if (kind === 'lower') return String(text).toLowerCase();
    if (kind === 'upper') return String(text).toUpperCase();
    return String(text).split('\n').map(function (line) { return CASES[kind](splitWords(line)); }).join('\n');
  }

  function jsonEscape(s) { return JSON.stringify(String(s)).slice(1, -1); }
  // Accepts a quoted JSON string literal, or the inside of one (stray quotes / raw newlines tolerated).
  function jsonUnescape(s) {
    const t = String(s);
    let lit;
    if (/^\s*"[\s\S]*"\s*$/.test(t)) lit = t.trim();
    else {
      lit = '"';
      for (let i = 0; i < t.length; i++) {
        const c = t[i];
        if (c === '\\' && i + 1 < t.length) { lit += c + t[i + 1]; i++; }
        else if (c === '"') lit += '\\"';
        else if (c === '\n') lit += '\\n';
        else if (c === '\r') lit += '\\r';
        else if (c === '\t') lit += '\\t';
        else lit += c;
      }
      lit += '"';
    }
    try {
      const v = JSON.parse(lit);
      return typeof v === 'string' ? { ok: true, text: v } : { ok: false };
    } catch (e) { return { ok: false }; }
  }
  const HTML_ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  const HTML_NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0', copy: '©', reg: '®', trade: '™', hellip: '…', mdash: '—', ndash: '–', laquo: '«', raquo: '»', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', middot: '·', times: '×', divide: '÷', yen: '¥', euro: '€', deg: '°', bull: '•', ensp: '\u2002', emsp: '\u2003', thinsp: '\u2009' };
  function htmlEscape(s) { return String(s).replace(/[&<>"']/g, function (c) { return HTML_ESC[c]; }); }
  function htmlUnescape(s) {
    return String(s).replace(/&(#x[0-9a-f]+|#\d+|[a-z]+\d*);/gi, function (all, body) {
      if (body[0] === '#') {
        const cp = body[1] === 'x' || body[1] === 'X' ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
        if (!isFinite(cp) || cp < 0 || cp > 0x10FFFF || (cp >= 0xD800 && cp <= 0xDFFF)) return all;
        return String.fromCodePoint(cp);
      }
      if (Object.prototype.hasOwnProperty.call(HTML_NAMED, body)) return HTML_NAMED[body];
      if (/^(AMP|LT|GT|QUOT)$/.test(body)) return HTML_NAMED[body.toLowerCase()];
      return all;
    });
  }
  // Non-ASCII (and control chars) → \uXXXX, astral chars as surrogate pairs (JS / JSON / Java style)
  function unicodeEscape(s) {
    let out = '';
    const t = String(s);
    for (let i = 0; i < t.length; i++) {
      const c = t.charCodeAt(i);
      if (c >= 0x20 && c < 0x7f) out += t[i];
      else if (c === 10) out += '\\n';
      else if (c === 9) out += '\\t';
      else if (c === 13) out += '\\r';
      else out += '\\u' + c.toString(16).padStart(4, '0');
    }
    return out;
  }
  function unicodeUnescape(s) {
    return String(s)
      .replace(/\\u\{([0-9a-fA-F]{1,6})\}/g, function (a, h) { const cp = parseInt(h, 16); return cp <= 0x10FFFF ? String.fromCodePoint(cp) : a; })
      .replace(/\\u([0-9a-fA-F]{4})/g, function (a, h) { return String.fromCharCode(parseInt(h, 16)); })
      .replace(/\\x([0-9a-fA-F]{2})/g, function (a, h) { return String.fromCharCode(parseInt(h, 16)); })
      .replace(/\\([ntr])/g, function (a, c) { return c === 'n' ? '\n' : c === 't' ? '\t' : '\r'; });
  }

  function textStats(s) {
    const t = String(s == null ? '' : s);
    let cps = 0;
    for (const ch of t) { cps++; void ch; }
    return { chars: cps, units: t.length, bytes: utf8(t).length, lines: t ? t.split('\n').length : 0 };
  }

  /* ---------- hashes (pure JS; SHA-* also through crypto.subtle when present) ---------- */
  function md5(bytes) {
    const K = new Int32Array(64), S = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21];
    for (let i = 0; i < 64; i++) K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296) | 0;
    const n = bytes.length, total = ((n + 8) >>> 6) + 1, w = new Int32Array(total * 16);
    for (let i = 0; i < n; i++) w[i >> 2] |= bytes[i] << ((i % 4) * 8);
    w[n >> 2] |= 0x80 << ((n % 4) * 8);
    w[total * 16 - 2] = (n * 8) | 0;
    w[total * 16 - 1] = Math.floor(n / 536870912) | 0;
    let a0 = 0x67452301, b0 = 0xefcdab89 | 0, c0 = 0x98badcfe | 0, d0 = 0x10325476;
    for (let o = 0; o < w.length; o += 16) {
      let a = a0, b = b0, c = c0, d = d0;
      for (let i = 0; i < 64; i++) {
        let f, g;
        if (i < 16) { f = (b & c) | (~b & d); g = i; }
        else if (i < 32) { f = (d & b) | (~d & c); g = (5 * i + 1) % 16; }
        else if (i < 48) { f = b ^ c ^ d; g = (3 * i + 5) % 16; }
        else { f = c ^ (b | ~d); g = (7 * i) % 16; }
        const tmp = d; d = c; c = b;
        const x = (a + f + K[i] + w[o + g]) | 0;
        const s = S[(i >> 4) * 4 + (i % 4)];
        b = (b + ((x << s) | (x >>> (32 - s)))) | 0;
        a = tmp;
      }
      a0 = (a0 + a) | 0; b0 = (b0 + b) | 0; c0 = (c0 + c) | 0; d0 = (d0 + d) | 0;
    }
    const out = new Uint8Array(16);
    [a0, b0, c0, d0].forEach(function (v, k) { for (let j = 0; j < 4; j++) out[k * 4 + j] = (v >>> (8 * j)) & 255; });
    return out;
  }
  function padBE(bytes) {
    const n = bytes.length, total = ((n + 8) >>> 6) + 1, w = new Int32Array(total * 16);
    for (let i = 0; i < n; i++) w[i >> 2] |= bytes[i] << (24 - (i % 4) * 8);
    w[n >> 2] |= 0x80 << (24 - (n % 4) * 8);
    w[total * 16 - 1] = (n * 8) | 0;
    w[total * 16 - 2] = Math.floor(n / 536870912) | 0;
    return w;
  }
  function wordsBE(h) {
    const out = new Uint8Array(h.length * 4);
    h.forEach(function (v, k) { for (let j = 0; j < 4; j++) out[k * 4 + j] = (v >>> (24 - 8 * j)) & 255; });
    return out;
  }
  function sha1(bytes) {
    const w = padBE(bytes), W = new Int32Array(80);
    let h0 = 0x67452301, h1 = 0xefcdab89 | 0, h2 = 0x98badcfe | 0, h3 = 0x10325476, h4 = 0xc3d2e1f0 | 0;
    for (let o = 0; o < w.length; o += 16) {
      for (let i = 0; i < 16; i++) W[i] = w[o + i];
      for (let i = 16; i < 80; i++) { const x = W[i - 3] ^ W[i - 8] ^ W[i - 14] ^ W[i - 16]; W[i] = (x << 1) | (x >>> 31); }
      let a = h0, b = h1, c = h2, d = h3, e = h4;
      for (let i = 0; i < 80; i++) {
        let f, k;
        if (i < 20) { f = (b & c) | (~b & d); k = 0x5a827999; }
        else if (i < 40) { f = b ^ c ^ d; k = 0x6ed9eba1; }
        else if (i < 60) { f = (b & c) | (b & d) | (c & d); k = 0x8f1bbcdc | 0; }
        else { f = b ^ c ^ d; k = 0xca62c1d6 | 0; }
        const t = (((a << 5) | (a >>> 27)) + f + e + k + W[i]) | 0;
        e = d; d = c; c = (b << 30) | (b >>> 2); b = a; a = t;
      }
      h0 = (h0 + a) | 0; h1 = (h1 + b) | 0; h2 = (h2 + c) | 0; h3 = (h3 + d) | 0; h4 = (h4 + e) | 0;
    }
    return wordsBE([h0, h1, h2, h3, h4]);
  }
  const K256 = new Int32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
    0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
    0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
    0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2]);
  function sha256(bytes) {
    const w = padBE(bytes), W = new Int32Array(64);
    const H = new Int32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
    const r = function (x, n) { return (x >>> n) | (x << (32 - n)); };
    for (let o = 0; o < w.length; o += 16) {
      for (let i = 0; i < 16; i++) W[i] = w[o + i];
      for (let i = 16; i < 64; i++) {
        const s0 = r(W[i - 15], 7) ^ r(W[i - 15], 18) ^ (W[i - 15] >>> 3);
        const s1 = r(W[i - 2], 17) ^ r(W[i - 2], 19) ^ (W[i - 2] >>> 10);
        W[i] = (W[i - 16] + s0 + W[i - 7] + s1) | 0;
      }
      let a = H[0], b = H[1], c = H[2], d = H[3], e = H[4], f = H[5], g = H[6], h = H[7];
      for (let i = 0; i < 64; i++) {
        const t1 = (h + (r(e, 6) ^ r(e, 11) ^ r(e, 25)) + ((e & f) ^ (~e & g)) + K256[i] + W[i]) | 0;
        const t2 = ((r(a, 2) ^ r(a, 13) ^ r(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
        h = g; g = f; f = e; e = (d + t1) | 0; d = c; c = b; b = a; a = (t1 + t2) | 0;
      }
      H[0] += a; H[1] += b; H[2] += c; H[3] += d; H[4] += e; H[5] += f; H[6] += g; H[7] += h;
    }
    return wordsBE(Array.prototype.slice.call(H));
  }
  // SHA-512 / SHA-384 on 32-bit halves (hi, lo)
  const K512 = [
    0x428a2f98, 0xd728ae22, 0x71374491, 0x23ef65cd, 0xb5c0fbcf, 0xec4d3b2f, 0xe9b5dba5, 0x8189dbbc, 0x3956c25b, 0xf348b538,
    0x59f111f1, 0xb605d019, 0x923f82a4, 0xaf194f9b, 0xab1c5ed5, 0xda6d8118, 0xd807aa98, 0xa3030242, 0x12835b01, 0x45706fbe,
    0x243185be, 0x4ee4b28c, 0x550c7dc3, 0xd5ffb4e2, 0x72be5d74, 0xf27b896f, 0x80deb1fe, 0x3b1696b1, 0x9bdc06a7, 0x25c71235,
    0xc19bf174, 0xcf692694, 0xe49b69c1, 0x9ef14ad2, 0xefbe4786, 0x384f25e3, 0x0fc19dc6, 0x8b8cd5b5, 0x240ca1cc, 0x77ac9c65,
    0x2de92c6f, 0x592b0275, 0x4a7484aa, 0x6ea6e483, 0x5cb0a9dc, 0xbd41fbd4, 0x76f988da, 0x831153b5, 0x983e5152, 0xee66dfab,
    0xa831c66d, 0x2db43210, 0xb00327c8, 0x98fb213f, 0xbf597fc7, 0xbeef0ee4, 0xc6e00bf3, 0x3da88fc2, 0xd5a79147, 0x930aa725,
    0x06ca6351, 0xe003826f, 0x14292967, 0x0a0e6e70, 0x27b70a85, 0x46d22ffc, 0x2e1b2138, 0x5c26c926, 0x4d2c6dfc, 0x5ac42aed,
    0x53380d13, 0x9d95b3df, 0x650a7354, 0x8baf63de, 0x766a0abb, 0x3c77b2a8, 0x81c2c92e, 0x47edaee6, 0x92722c85, 0x1482353b,
    0xa2bfe8a1, 0x4cf10364, 0xa81a664b, 0xbc423001, 0xc24b8b70, 0xd0f89791, 0xc76c51a3, 0x0654be30, 0xd192e819, 0xd6ef5218,
    0xd6990624, 0x5565a910, 0xf40e3585, 0x5771202a, 0x106aa070, 0x32bbd1b8, 0x19a4c116, 0xb8d2d0c8, 0x1e376c08, 0x5141ab53,
    0x2748774c, 0xdf8eeb99, 0x34b0bcb5, 0xe19b48a8, 0x391c0cb3, 0xc5c95a63, 0x4ed8aa4a, 0xe3418acb, 0x5b9cca4f, 0x7763e373,
    0x682e6ff3, 0xd6b2b8a3, 0x748f82ee, 0x5defb2fc, 0x78a5636f, 0x43172f60, 0x84c87814, 0xa1f0ab72, 0x8cc70208, 0x1a6439ec,
    0x90befffa, 0x23631e28, 0xa4506ceb, 0xde82bde9, 0xbef9a3f7, 0xb2c67915, 0xc67178f2, 0xe372532b, 0xca273ece, 0xea26619c,
    0xd186b8c7, 0x21c0c207, 0xeada7dd6, 0xcde0eb1e, 0xf57d4f7f, 0xee6ed178, 0x06f067aa, 0x72176fba, 0x0a637dc5, 0xa2c898a6,
    0x113f9804, 0xbef90dae, 0x1b710b35, 0x131c471b, 0x28db77f5, 0x23047d84, 0x32caab7b, 0x40c72493, 0x3c9ebe0a, 0x15c9bebc,
    0x431d67c4, 0x9c100d4c, 0x4cc5d4be, 0xcb3e42b6, 0x597f299c, 0xfc657e2a, 0x5fcb6fab, 0x3ad6faec, 0x6c44198c, 0x4a475817];
  const IV512 = [0x6a09e667, 0xf3bcc908, 0xbb67ae85, 0x84caa73b, 0x3c6ef372, 0xfe94f82b, 0xa54ff53a, 0x5f1d36f1,
    0x510e527f, 0xade682d1, 0x9b05688c, 0x2b3e6c1f, 0x1f83d9ab, 0xfb41bd6b, 0x5be0cd19, 0x137e2179];
  const IV384 = [0xcbbb9d5d, 0xc1059ed8, 0x629a292a, 0x367cd507, 0x9159015a, 0x3070dd17, 0x152fecd8, 0xf70e5939,
    0x67332667, 0xffc00b31, 0x8eb44a87, 0x68581511, 0xdb0c2e0d, 0x64f98fa7, 0x47b5481d, 0xbefa4fa4];
  function sha512core(bytes, iv, outWords) {
    const n = bytes.length, blocks = Math.floor((n + 16) / 128) + 1;
    const w = new Int32Array(blocks * 32);
    for (let i = 0; i < n; i++) w[i >> 2] |= bytes[i] << (24 - (i % 4) * 8);
    w[n >> 2] |= 0x80 << (24 - (n % 4) * 8);
    w[blocks * 32 - 1] = (n * 8) | 0;
    w[blocks * 32 - 2] = Math.floor(n / 536870912) | 0;
    const H = Int32Array.from(iv), W = new Int32Array(160);
    for (let o = 0; o < w.length; o += 32) {
      for (let i = 0; i < 32; i++) W[i] = w[o + i];
      for (let i = 16; i < 80; i++) {
        // s0 = rotr1 ^ rotr8 ^ shr7 of W[i-15]; s1 = rotr19 ^ rotr61 ^ shr6 of W[i-2]
        let xh = W[(i - 15) * 2], xl = W[(i - 15) * 2 + 1];
        const s0h = ((xh >>> 1) | (xl << 31)) ^ ((xh >>> 8) | (xl << 24)) ^ (xh >>> 7);
        const s0l = ((xl >>> 1) | (xh << 31)) ^ ((xl >>> 8) | (xh << 24)) ^ ((xl >>> 7) | (xh << 25));
        xh = W[(i - 2) * 2]; xl = W[(i - 2) * 2 + 1];
        const s1h = ((xh >>> 19) | (xl << 13)) ^ ((xl >>> 29) | (xh << 3)) ^ (xh >>> 6);
        const s1l = ((xl >>> 19) | (xh << 13)) ^ ((xh >>> 29) | (xl << 3)) ^ ((xl >>> 6) | (xh << 26));
        let lo = (s0l >>> 0) + (s1l >>> 0) + (W[(i - 7) * 2 + 1] >>> 0) + (W[(i - 16) * 2 + 1] >>> 0);
        const hi = s0h + s1h + W[(i - 7) * 2] + W[(i - 16) * 2] + Math.floor(lo / 4294967296);
        W[i * 2] = hi | 0; W[i * 2 + 1] = lo | 0;
      }
      let ah = H[0], al = H[1], bh = H[2], bl = H[3], ch = H[4], cl = H[5], dh = H[6], dl = H[7];
      let eh = H[8], el = H[9], fh = H[10], fl = H[11], gh = H[12], gl = H[13], hh = H[14], hl = H[15];
      for (let i = 0; i < 80; i++) {
        const S1h = ((eh >>> 14) | (el << 18)) ^ ((eh >>> 18) | (el << 14)) ^ ((el >>> 9) | (eh << 23));
        const S1l = ((el >>> 14) | (eh << 18)) ^ ((el >>> 18) | (eh << 14)) ^ ((eh >>> 9) | (el << 23));
        const chh = (eh & fh) ^ (~eh & gh), chl = (el & fl) ^ (~el & gl);
        let lo = (hl >>> 0) + (S1l >>> 0) + (chl >>> 0) + (K512[i * 2 + 1] >>> 0) + (W[i * 2 + 1] >>> 0);
        const t1h = (hh + S1h + chh + K512[i * 2] + W[i * 2] + Math.floor(lo / 4294967296)) | 0, t1l = lo | 0;
        const S0h = ((ah >>> 28) | (al << 4)) ^ ((al >>> 2) | (ah << 30)) ^ ((al >>> 7) | (ah << 25));
        const S0l = ((al >>> 28) | (ah << 4)) ^ ((ah >>> 2) | (al << 30)) ^ ((ah >>> 7) | (al << 25));
        const mjh = (ah & bh) ^ (ah & ch) ^ (bh & ch), mjl = (al & bl) ^ (al & cl) ^ (bl & cl);
        lo = (S0l >>> 0) + (mjl >>> 0);
        const t2h = (S0h + mjh + Math.floor(lo / 4294967296)) | 0, t2l = lo | 0;
        hh = gh; hl = gl; gh = fh; gl = fl; fh = eh; fl = el;
        lo = (dl >>> 0) + (t1l >>> 0);
        eh = (dh + t1h + Math.floor(lo / 4294967296)) | 0; el = lo | 0;
        dh = ch; dl = cl; ch = bh; cl = bl; bh = ah; bl = al;
        lo = (t1l >>> 0) + (t2l >>> 0);
        ah = (t1h + t2h + Math.floor(lo / 4294967296)) | 0; al = lo | 0;
      }
      const add = [ah, al, bh, bl, ch, cl, dh, dl, eh, el, fh, fl, gh, gl, hh, hl];
      for (let k = 0; k < 16; k += 2) {
        const lo = (H[k + 1] >>> 0) + (add[k + 1] >>> 0);
        H[k] = (H[k] + add[k] + Math.floor(lo / 4294967296)) | 0;
        H[k + 1] = lo | 0;
      }
    }
    return wordsBE(Array.prototype.slice.call(H, 0, outWords));
  }
  function sha512(bytes) { return sha512core(bytes, IV512, 16); }
  function sha384(bytes) { return sha512core(bytes, IV384, 12); }

  const HASHES = {
    md5: { fn: md5, block: 64, label: 'MD5' },
    sha1: { fn: sha1, block: 64, label: 'SHA-1' },
    sha256: { fn: sha256, block: 64, label: 'SHA-256' },
    sha384: { fn: sha384, block: 128, label: 'SHA-384' },
    sha512: { fn: sha512, block: 128, label: 'SHA-512' }
  };
  function hashName(name) { return String(name || '').toLowerCase().replace(/[^a-z0-9]/g, ''); }
  function digest(name, bytes) { const h = HASHES[hashName(name)]; return h ? h.fn(bytes) : null; }
  // HMAC (RFC 2104) over any of the hashes above; `fn` may be a name or one of the functions.
  function hmac(fn, key, msg) {
    let h = null;
    if (typeof fn === 'function') { for (const k in HASHES) if (HASHES[k].fn === fn) h = HASHES[k]; }
    else h = HASHES[hashName(fn)];
    if (!h) return null;
    const B = h.block;
    const k0 = key.length > B ? h.fn(key) : key;
    const kk = new Uint8Array(B); kk.set(k0);
    const ip = new Uint8Array(B + msg.length);
    for (let i = 0; i < B; i++) ip[i] = kk[i] ^ 0x36;
    ip.set(msg, B);
    const inner = h.fn(ip);
    const op = new Uint8Array(B + inner.length);
    for (let i = 0; i < B; i++) op[i] = kk[i] ^ 0x5c;
    op.set(inner, B);
    return h.fn(op);
  }

  /* ---------- UUID ---------- */
  function rand(n) {
    const bytes = new Uint8Array(n);
    if (typeof crypto !== 'undefined' && crypto && crypto.getRandomValues) crypto.getRandomValues(bytes);
    else for (let i = 0; i < n; i++) bytes[i] = Math.floor(Math.random() * 256);
    return bytes;
  }
  function fmtUuid(bytes) {
    const h = bytesToHex(bytes);
    return h.slice(0, 8) + '-' + h.slice(8, 12) + '-' + h.slice(12, 16) + '-' + h.slice(16, 20) + '-' + h.slice(20);
  }
  function uuid4() {
    const bytes = rand(16);
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    return fmtUuid(bytes);
  }
  // RFC 9562 v7: 48-bit Unix ms, then random; sortable by creation time
  function uuid7(ms) {
    const bytes = rand(16);
    let t = Math.floor(ms === undefined ? Date.now() : ms);
    for (let i = 5; i >= 0; i--) { bytes[i] = t % 256; t = Math.floor(t / 256); }
    bytes[6] = (bytes[6] & 0x0f) | 0x70;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    return fmtUuid(bytes);
  }

  /* ---------- time zones ---------- */
  // The zone this code runs in ("Asia/Shanghai"), or '' when Intl cannot tell.
  function localZone() {
    try { return Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (e) { return ''; }
  }
  const zoneFmts = {};
  function zoneFmt(tz) {
    if (!zoneFmts[tz]) {
      zoneFmts[tz] = new Intl.DateTimeFormat('en-US', {
        timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric',
        hour: 'numeric', minute: 'numeric', second: 'numeric', weekday: 'short', era: 'short'
      });
    }
    return zoneFmts[tz];
  }
  // Is tz an IANA zone this engine knows? ('' / 'local' mean the local zone.)
  function validZone(tz) {
    if (!tz || tz === 'local') return true;
    try { zoneFmt(tz).format(0); return true; } catch (e) { return false; }
  }
  const WD = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
  // Wall-clock fields of an instant in tz (local zone when tz is empty): { y, mo (1-12), d, h, mi, s, ms, wd, off (minutes east of UTC) }
  function wallOf(ms, tz) {
    const D = new Date(ms);
    if (!tz || tz === 'local') {
      return { y: D.getFullYear(), mo: D.getMonth() + 1, d: D.getDate(), h: D.getHours(), mi: D.getMinutes(), s: D.getSeconds(), ms: D.getMilliseconds(), wd: D.getDay(), off: -D.getTimezoneOffset() };
    }
    const parts = zoneFmt(tz).formatToParts(D);
    const o = {};
    for (const p of parts) o[p.type] = p.value;
    let y = Number(o.year);
    if (o.era === 'BC' || o.era === 'B') y = 1 - y;
    const w = { y: y, mo: Number(o.month), d: Number(o.day), h: Number(o.hour) % 24, mi: Number(o.minute), s: Number(o.second), ms: Math.floor(((ms % 1000) + 1000) % 1000), wd: WD[o.weekday] };
    const U = new Date(0);
    U.setUTCFullYear(w.y, w.mo - 1, w.d);
    U.setUTCHours(w.h, w.mi, w.s, 0);
    w.off = Math.round((U.getTime() + w.ms - ms) / 60000);
    return w;
  }
  // Wall-clock time in tz → instant. null when that wall time does not exist there (a DST gap);
  // an ambiguous one (DST fall-back) gives the earlier instant.
  function instantOf(y, mo, d, h, mi, s, tz) {
    if (!tz || tz === 'local') {
      const D = new Date(2000, 0, 1, 0, 0, 0, 0);
      D.setFullYear(y, mo - 1, d);
      D.setHours(h, mi, s, 0);
      if (D.getFullYear() !== y || D.getMonth() !== mo - 1 || D.getDate() !== d || D.getHours() !== h || D.getMinutes() !== mi) return null;
      // the earlier of two identical wall times (fall-back): try one hour before
      const E = new Date(D.getTime() - 3600000);
      if (E.getHours() === h && E.getMinutes() === mi && E.getDate() === d) return E.getTime();
      return D.getTime();
    }
    const U = new Date(0); U.setUTCFullYear(y, mo - 1, d); U.setUTCHours(h, mi, s, 0);
    const guess = U.getTime();
    const cands = [];
    for (const probe of [guess - 86400000 / 2, guess + 86400000 / 2, guess]) {
      const off = wallOf(probe, tz).off;
      const t = guess - off * 60000;
      if (cands.indexOf(t) < 0) cands.push(t);
    }
    cands.sort(function (a, b) { return a - b; });
    for (const t of cands) {
      const w = wallOf(t, tz);
      if (w.y === y && w.mo === mo && w.d === d && w.h === h && w.mi === mi && w.s === s) return t;
    }
    return null;
  }
  function fmtOff(min) {
    const a = Math.abs(min);
    return (min >= 0 ? '+' : '-') + pad2(Math.floor(a / 60)) + ':' + pad2(a % 60);
  }
  // "2027-01-01 09:00:00" (+ ".123" when withMs) in tz, with its offset and weekday
  function fmtZoned(ms, tz, withMs) {
    const w = wallOf(ms, tz);
    return {
      text: fmtYear(w.y) + '-' + pad2(w.mo) + '-' + pad2(w.d) + ' ' + pad2(w.h) + ':' + pad2(w.mi) + ':' + pad2(w.s) + (withMs ? '.' + pad3(w.ms) : ''),
      iso: fmtYear(w.y) + '-' + pad2(w.mo) + '-' + pad2(w.d) + 'T' + pad2(w.h) + ':' + pad2(w.mi) + ':' + pad2(w.s) + (withMs && w.ms ? '.' + pad3(w.ms) : '') + (w.off === 0 && tz === 'UTC' ? 'Z' : fmtOff(w.off)),
      offset: fmtOff(w.off), wd: w.wd
    };
  }
  function daysIn(y, mo) { return new Date(Date.UTC(2001, mo, 0)).getUTCDate() + (mo === 2 && ((y % 4 === 0 && y % 100 !== 0) || y % 400 === 0) ? 1 : 0); }
  function dowOf(y, mo, d) { const D = new Date(0); D.setUTCFullYear(y, mo - 1, d); return D.getUTCDay(); }

  /* ---------- cron ---------- */
  const MON_NAMES = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  const DOW_NAMES = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
  const CRON_FIELDS = {
    sec: { min: 0, max: 59 }, min: { min: 0, max: 59 }, hour: { min: 0, max: 23 },
    dom: { min: 1, max: 31 }, mon: { min: 1, max: 12, names: MON_NAMES }, dow: { min: 0, max: 7, names: DOW_NAMES },
    year: { min: 1970, max: 2199 }
  };
  const CRON_MACROS = {
    '@yearly': '0 0 1 1 *', '@annually': '0 0 1 1 *', '@monthly': '0 0 1 * *', '@weekly': '0 0 * * 0',
    '@daily': '0 0 * * *', '@midnight': '0 0 * * *', '@hourly': '0 * * * *'
  };
  function cronErr(code, field, token, extra) { return { ok: false, error: { code: code, field: field || '', token: token === undefined ? '' : String(token), extra: extra } }; }

  // One field → { star, any, values:Set, items:[{kind, a, b, step}], special:[…] } or an error.
  function parseCronField(text, name) {
    const spec = CRON_FIELDS[name];
    const out = { raw: text, star: text[0] === '*' || text[0] === '?', values: new Set(), items: [], special: [] };
    if (text === '?' && name !== 'dom' && name !== 'dow') return cronErr('question', name, text);
    function num(tok) {
      let t = tok.toUpperCase();
      if (spec.names) {
        const k = spec.names.indexOf(t);
        if (k >= 0) return name === 'mon' ? k + 1 : k;
      }
      if (!/^\d+$/.test(t)) return NaN;
      return Number(t);
    }
    const parts = text.split(',');
    for (const part of parts) {
      if (!part) return cronErr('empty', name, text);
      const P = part.toUpperCase();
      // specials
      if (name === 'dom') {
        let m;
        if (P === 'L') { out.special.push({ kind: 'last', off: 0 }); out.items.push({ kind: 'last', off: 0 }); continue; }
        if ((m = /^L-(\d{1,2})$/.exec(P))) { const o = Number(m[1]); if (o > 30) return cronErr('range', name, part); out.special.push({ kind: 'last', off: o }); out.items.push({ kind: 'last', off: o }); continue; }
        if (P === 'LW' || P === 'WL') { out.special.push({ kind: 'lastWork' }); out.items.push({ kind: 'lastWork' }); continue; }
        if ((m = /^(\d{1,2})W$/.exec(P))) { const d = Number(m[1]); if (d < 1 || d > 31) return cronErr('range', name, part); out.special.push({ kind: 'nearWork', d: d }); out.items.push({ kind: 'nearWork', d: d }); continue; }
      }
      if (name === 'dow') {
        let m;
        if ((m = /^([0-7]|[A-Z]{3})#([1-5])$/.exec(P))) { let d = num(m[1]); if (isNaN(d)) return cronErr('value', name, part); d %= 7; out.special.push({ kind: 'nth', dow: d, n: Number(m[2]) }); out.items.push({ kind: 'nth', dow: d, n: Number(m[2]) }); continue; }
        if ((m = /^([0-7]|[A-Z]{3})L$/.exec(P))) { let d = num(m[1]); if (isNaN(d)) return cronErr('value', name, part); d %= 7; out.special.push({ kind: 'lastDow', dow: d }); out.items.push({ kind: 'lastDow', dow: d }); continue; }
        if (P === 'L') { out.values.add(6); out.items.push({ kind: 'single', a: 6 }); continue; } // Quartz: L alone in day-of-week = Saturday
      }
      let body = part, step = 0;
      const slash = part.indexOf('/');
      if (slash >= 0) {
        body = part.slice(0, slash);
        const st = part.slice(slash + 1);
        if (!/^\d+$/.test(st)) return cronErr('step', name, part);
        step = Number(st);
        if (step < 1) return cronErr('step0', name, part);
      }
      let a, b;
      if (body === '*' || body === '?') { a = spec.min; b = name === 'dow' ? 6 : spec.max; out.items.push(step ? { kind: 'step', a: a, b: b, step: step, fromStar: true } : { kind: 'any' }); }
      else {
        const dash = body.indexOf('-');
        if (dash > 0) {
          a = num(body.slice(0, dash)); b = num(body.slice(dash + 1));
          if (isNaN(a) || isNaN(b)) return cronErr('value', name, part);
        } else {
          a = num(body);
          if (isNaN(a)) return cronErr('value', name, part);
          b = step ? (name === 'dow' ? 6 : spec.max) : a;
        }
        if (a < spec.min || a > spec.max || b < spec.min || b > spec.max) return cronErr('range', name, part, spec.min + '-' + spec.max);
        if (name === 'dow' && b === 7 && a <= 6 && dash > 0) { /* 5-7 = Fri..Sun */ }
        else if (b < a) return cronErr('order', name, part);
        out.items.push(step ? { kind: 'step', a: a, b: b, step: step } : a === b ? { kind: 'single', a: a } : { kind: 'range', a: a, b: b });
      }
      for (let v = a; v <= b; v += step || 1) out.values.add(name === 'dow' ? v % 7 : v);
    }
    out.any = out.star && out.items.length === 1 && out.items[0].kind === 'any';
    return { ok: true, field: out };
  }

  // "*/5 * * * *", "0 30 9 * * MON-FRI" (seconds first), Quartz "0 0 12 ? * WED 2027", macros.
  function cronParse(expr) {
    let s = String(expr == null ? '' : expr).trim().replace(/\s+/g, ' ');
    if (!s) return cronErr('empty_expr');
    const low = s.toLowerCase();
    if (low === '@reboot') return cronErr('reboot');
    let macro = null;
    if (low[0] === '@') {
      if (!CRON_MACROS[low]) return cronErr('macro', '', s);
      macro = low;
      s = CRON_MACROS[low];
    }
    const toks = s.split(' ');
    let names;
    if (toks.length === 5) names = ['min', 'hour', 'dom', 'mon', 'dow'];
    else if (toks.length === 6) names = ['sec', 'min', 'hour', 'dom', 'mon', 'dow'];
    else if (toks.length === 7) names = ['sec', 'min', 'hour', 'dom', 'mon', 'dow', 'year'];
    else return cronErr('count', '', toks.length);
    const f = {};
    for (let k = 0; k < names.length; k++) {
      const r = parseCronField(toks[k], names[k]);
      if (!r.ok) return r;
      f[names[k]] = r.field;
    }
    if (!f.sec) { const r = parseCronField('0', 'sec'); f.sec = r.field; }
    if (!f.year) { const r = parseCronField('*', 'year'); f.year = r.field; }
    const warnings = [];
    const domR = !f.dom.star, dowR = !f.dow.star;
    if (domR && dowR) warnings.push('domOrDow');
    if (toks.length === 6) warnings.push('seconds');
    // a day-of-month that no allowed month has
    if (domR && !f.dom.special.length) {
      let okDay = false;
      for (const mo of f.mon.values) for (const d of f.dom.values) if (d <= (mo === 2 ? 29 : [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][mo - 1])) okDay = true;
      if (!okDay && !dowR) warnings.push('neverDay');
      else if (!dowR && f.mon.values.has(2) && f.mon.values.size === 1 && f.dom.values.size === 1 && f.dom.values.has(29)) warnings.push('leapOnly');
    }
    return {
      ok: true, fields: f, count: toks.length, hasSeconds: toks.length >= 6, hasYear: toks.length === 7,
      normalized: toks.join(' '), macro: macro, warnings: warnings
    };
  }

  function lastWorkday(y, mo) {
    let d = daysIn(y, mo);
    while (true) { const w = dowOf(y, mo, d); if (w !== 0 && w !== 6) return d; d--; }
  }
  // Quartz nW: the weekday nearest day n, not crossing into another month
  function nearWorkday(y, mo, n) {
    const dim = daysIn(y, mo);
    if (n > dim) return -1;
    const w = dowOf(y, mo, n);
    if (w >= 1 && w <= 5) return n;
    if (w === 6) return n > 1 ? n - 1 : n + 2;
    return n < dim ? n + 1 : n - 2;
  }
  function domHit(F, y, mo, d) {
    if (F.dom.values.has(d)) return true;
    for (const sp of F.dom.special) {
      if (sp.kind === 'last' && d === daysIn(y, mo) - sp.off) return true;
      if (sp.kind === 'lastWork' && d === lastWorkday(y, mo)) return true;
      if (sp.kind === 'nearWork' && d === nearWorkday(y, mo, sp.d)) return true;
    }
    return false;
  }
  function dowHit(F, y, mo, d) {
    const w = dowOf(y, mo, d);
    if (F.dow.values.has(w)) return true;
    for (const sp of F.dow.special) {
      if (sp.dow !== w) continue;
      if (sp.kind === 'nth' && Math.ceil(d / 7) === sp.n) return true;
      if (sp.kind === 'lastDow' && d + 7 > daysIn(y, mo)) return true;
    }
    return false;
  }
  function dayHit(F, y, mo, d) {
    const domStar = F.dom.star, dowStar = F.dow.star;
    // classic crontab: when either field starts with * (or ?) both must match, otherwise either one
    if (domStar || dowStar) return (F.dom.any || domHit(F, y, mo, d)) && (F.dow.any || dowHit(F, y, mo, d));
    return domHit(F, y, mo, d) || dowHit(F, y, mo, d);
  }
  function sortedOf(set) { return Array.from(set).sort(function (a, b) { return a - b; }); }
  function nextIn(list, v) { for (const x of list) if (x >= v) return x; return -1; }

  // The next `count` run times after fromMs, as instants (ms). tz: IANA zone, '' = local.
  // → { times: [ms], skipped: n (wall times lost to DST gaps), exhausted: bool }
  function cronNext(parsed, fromMs, count, tz) {
    const F = parsed.fields;
    const S = sortedOf(F.sec.values), MI = sortedOf(F.min.values), H = sortedOf(F.hour.values), MO = sortedOf(F.mon.values);
    const YR = F.year.star ? null : sortedOf(F.year.values);
    const times = [];
    let skipped = 0;
    let w = wallOf(fromMs, tz);
    // start one second after `from`
    let y = w.y, mo = w.mo, d = w.d, h = w.h, mi = w.mi, s = w.s + 1;
    let guard = 0;
    const maxYear = y + (YR ? 400 : 30);
    while (times.length < count && guard++ < 200000) {
      if (s > 59) { s = 0; mi++; }
      if (mi > 59) { mi = 0; h++; }
      if (h > 23) { h = 0; d++; }
      if (d > daysIn(y, mo)) { d = 1; mo++; }
      if (mo > 12) { mo = 1; y++; }
      if (y > maxYear || y > 2199) break;
      if (YR) {
        const ny = nextIn(YR, y);
        if (ny < 0) break;
        if (ny !== y) { y = ny; mo = 1; d = 1; h = 0; mi = 0; s = 0; }
      }
      const nmo = nextIn(MO, mo);
      if (nmo < 0) { y++; mo = 1; d = 1; h = 0; mi = 0; s = 0; continue; }
      if (nmo !== mo) { mo = nmo; d = 1; h = 0; mi = 0; s = 0; }
      if (!dayHit(F, y, mo, d)) { d++; h = 0; mi = 0; s = 0; continue; }
      const nh = nextIn(H, h);
      if (nh < 0) { d++; h = 0; mi = 0; s = 0; continue; }
      if (nh !== h) { h = nh; mi = 0; s = 0; }
      const nmi = nextIn(MI, mi);
      if (nmi < 0) { h++; mi = 0; s = 0; continue; }
      if (nmi !== mi) { mi = nmi; s = 0; }
      const ns = nextIn(S, s);
      if (ns < 0) { mi++; s = 0; continue; }
      s = ns;
      const t = instantOf(y, mo, d, h, mi, s, tz);
      if (t === null) skipped++;
      else if (t > fromMs && (!times.length || t > times[times.length - 1])) times.push(t);
      s++;
    }
    return { times: times, skipped: skipped, exhausted: times.length < count };
  }

  // ----- describing a cron expression in words -----
  const ZH_DOW = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
  const EN_DOW = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const EN_MON = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const EN_ORD = ['', 'first', 'second', 'third', 'fourth', 'fifth'];
  function enList(arr) { return arr.length <= 1 ? arr.join('') : arr.slice(0, -1).join(', ') + ' and ' + arr[arr.length - 1]; }
  function zhList(arr) { return arr.join('、'); }
  function enOrdinal(n) { const s = ['th', 'st', 'nd', 'rd'], v = n % 100; return n + (s[(v - 20) % 10] || s[v] || s[0]); }
  function isSingle(f) { return f.items.length === 1 && f.items[0].kind === 'single'; }
  function singles(f) { return f.items.every(function (it) { return it.kind === 'single'; }) ? f.items.map(function (it) { return it.a; }) : null; }
  function hhmm(h, m, s) { return pad2(h) + ':' + pad2(m) + (s ? ':' + pad2(s) : ''); }

  function stepOnly(f) { return f.items.every(function (it) { return it.kind === 'step'; }); }
  function fullStep(f, unit) { return f.items.length === 1 && f.items[0].kind === 'step' && f.items[0].a === CRON_FIELDS[unit].min && f.items[0].b >= (unit === 'dow' ? 6 : CRON_FIELDS[unit].max); }

  // One of sec / min / hour in words. unit: 'sec' | 'min' | 'hour'
  function describeUnit(f, unit, zh) {
    const Z = { sec: '秒', min: '分', hour: '点' }[unit];
    const ZN = { sec: '秒', min: '分钟', hour: '小时' }[unit];
    const E = { sec: 'second', min: 'minute', hour: 'hour' }[unit];
    const parts = f.items.map(function (it) {
      if (it.kind === 'any') return zh ? '每' + ZN : 'every ' + E;
      if (it.kind === 'single') return zh ? (unit === 'hour' ? it.a + ' 点' : '第 ' + it.a + ' ' + Z) : E + ' ' + it.a;
      if (it.kind === 'range') return zh ? (unit === 'hour' ? it.a + ' 点到 ' + it.b + ' 点' : '第 ' + it.a + '–' + it.b + ' ' + Z) : E + 's ' + it.a + ' through ' + it.b;
      const every = zh ? '每 ' + it.step + ' ' + ZN : 'every ' + it.step + ' ' + E + 's';
      if (it.a === CRON_FIELDS[unit].min && it.b === CRON_FIELDS[unit].max) return every;
      if (zh) return (unit === 'hour' ? it.a + ' 点到 ' + it.b + ' 点' : '第 ' + it.a + '–' + it.b + ' ' + Z) + '之间' + every;
      return every + (it.b === CRON_FIELDS[unit].max ? ' from ' + E + ' ' + it.a : ', ' + E + 's ' + it.a + ' through ' + it.b);
    });
    return zh ? zhList(parts) : enList(parts);
  }

  function describeTime(F, zh) {
    const sec = F.sec, min = F.min, hour = F.hour;
    const s0 = isSingle(sec) ? sec.items[0].a : null;
    const hs = singles(hour), ms = singles(min);
    // every second / minute
    if (min.any && hour.any) {
      if (sec.any) return zh ? '每秒' : 'every second';
      if (s0 === 0) return zh ? '每分钟' : 'every minute';
      if (s0 !== null) return zh ? '每分钟的第 ' + s0 + ' 秒' : 'at second ' + s0 + ' of every minute';
      return describeUnit(sec, 'sec', zh) + (zh ? '' : '');
    }
    // fixed clock times
    if (s0 !== null && ms && hs && ((ms.length === 1 && hs.length <= 6) || (hs.length === 1 && ms.length <= 4))) {
      const times = [];
      for (const h of hs) for (const m of ms) times.push(hhmm(h, m, s0));
      return zh ? zhList(times) : 'at ' + enList(times);
    }
    const onHour = ms && ms.length === 1 && ms[0] === 0;
    let out;
    if (zh) {
      const minTxt = min.any ? '每分钟' : ms ? zhList(ms.map(function (m) { return '第 ' + m + ' 分'; })) : describeUnit(min, 'min', true);
      if (hour.any) out = onHour ? '每小时整点' : ms ? '每小时的' + minTxt : minTxt;
      else {
        const hTxt = describeUnit(hour, 'hour', true);
        if (stepOnly(hour)) out = hTxt + (onHour ? '（整点）' : ms ? '的' + minTxt : '，' + minTxt);
        else out = hTxt + '，' + (onHour ? '每小时整点' : ms ? '每小时的' + minTxt : minTxt);
      }
      if (sec.any) out += '，每秒';
      else if (s0 !== 0) out += '，' + (s0 !== null ? '第 ' + s0 + ' 秒' : describeUnit(sec, 'sec', true));
      return out;
    }
    const minTxt = min.any ? 'every minute' : onHour ? 'on the hour' : ms ? 'at minute ' + enList(ms.map(String)) : describeUnit(min, 'min', false);
    if (hour.any) out = onHour ? 'every hour, on the hour' : ms ? minTxt + ' past every hour' : minTxt;
    else {
      let hTxt;
      if (hs) hTxt = 'during hour' + (hs.length > 1 ? 's ' : ' ') + enList(hs.map(String));
      else if (hour.items.length === 1 && hour.items[0].kind === 'range') hTxt = 'between ' + pad2(hour.items[0].a) + ':00 and ' + pad2(hour.items[0].b) + ':59';
      else hTxt = describeUnit(hour, 'hour', false);
      if (stepOnly(hour) && onHour) out = hTxt + ', on the hour';
      else out = minTxt + ', ' + hTxt;
    }
    if (sec.any) out = 'every second, ' + out;
    else if (s0 !== 0) out = (s0 !== null ? 'at second ' + s0 : describeUnit(sec, 'sec', false)) + ', ' + out;
    return out;
  }

  function describeDays(F, zh) {
    const dom = F.dom, dow = F.dow, mon = F.mon;
    const domR = !dom.any, dowR = !dow.any, monR = !mon.any;
    const dowInMonth = dow.items.some(function (it) { return it.kind === 'nth' || it.kind === 'lastDow'; });
    const domS = singles(dom), monS = singles(mon);
    if (zh) {
      const dd = !domR ? '' : zhList(dom.items.map(function (it) {
        if (it.kind === 'last') return it.off ? '最后一天往前 ' + it.off + ' 天' : '最后一天';
        if (it.kind === 'lastWork') return '最后一个工作日';
        if (it.kind === 'nearWork') return '离 ' + it.d + ' 日最近的工作日';
        if (it.kind === 'single') return it.a + ' 日';
        if (it.kind === 'range') return it.a + '–' + it.b + ' 日';
        if (it.kind === 'step') return '从 ' + it.a + ' 日起每 ' + it.step + ' 天' + (it.b < 31 ? '（到 ' + it.b + ' 日）' : '');
        return '';
      }));
      const ww = !dowR ? '' : zhList(dow.items.map(function (it) {
        if (it.kind === 'nth') return '第 ' + it.n + ' 个' + ZH_DOW[it.dow];
        if (it.kind === 'lastDow') return '最后一个' + ZH_DOW[it.dow];
        if (it.kind === 'single') return ZH_DOW[it.a % 7];
        if (it.kind === 'range') return it.a === 1 && it.b === 5 ? '工作日（周一至周五）' : ZH_DOW[it.a % 7] + '至' + ZH_DOW[it.b % 7];
        if (it.kind === 'step') return '从' + ZH_DOW[it.a] + '起每隔 ' + (it.step - 1) + ' 天';
        return '';
      }));
      const wwFull = !ww ? '' : dowInMonth || ww.indexOf('工作日') === 0 ? ww : '每' + ww;
      let base;
      if (dd && ww) base = dd + '或' + wwFull;
      else if (dd) base = dd;
      else if (ww) base = wwFull;
      else base = '';
      if (!monR) {
        if (!base) return '每天';
        if (dd) return '每月' + (/^\d/.test(base) ? ' ' : '') + base;
        return (dowInMonth ? '每月' : '') + base;
      }
      let mp;
      if (fullStep(mon, 'mon')) mp = '每 ' + mon.items[0].step + ' 个月';
      else mp = '每年 ' + zhList(mon.items.map(function (it) {
        if (it.kind === 'single') return it.a + ' 月';
        if (it.kind === 'range') return it.a + '–' + it.b + ' 月';
        return it.a + ' 月起每 ' + it.step + ' 个月';
      }));
      if (!base) return mp + '每天';
      if (dd && !ww && monS && monS.length === 1 && domS) return mp + ' ' + dd;
      return mp + '的' + (/^\d/.test(base) ? ' ' : '') + base;
    }
    const dd = !domR ? [] : dom.items.map(function (it) {
      if (it.kind === 'last') return it.off ? it.off + ' day' + (it.off > 1 ? 's' : '') + ' before the last day' : 'the last day';
      if (it.kind === 'lastWork') return 'the last weekday';
      if (it.kind === 'nearWork') return 'the weekday nearest the ' + enOrdinal(it.d);
      if (it.kind === 'single') return 'the ' + enOrdinal(it.a);
      if (it.kind === 'range') return 'the ' + enOrdinal(it.a) + ' through the ' + enOrdinal(it.b);
      if (it.kind === 'step') return 'every ' + it.step + ' days from the ' + enOrdinal(it.a) + (it.b < 31 ? ' to the ' + enOrdinal(it.b) : '');
      return '';
    });
    const ww = !dowR ? [] : dow.items.map(function (it) {
      if (it.kind === 'nth') return 'the ' + EN_ORD[it.n] + ' ' + EN_DOW[it.dow];
      if (it.kind === 'lastDow') return 'the last ' + EN_DOW[it.dow];
      if (it.kind === 'single') return EN_DOW[it.a % 7];
      if (it.kind === 'range') return EN_DOW[it.a % 7] + ' through ' + EN_DOW[it.b % 7];
      if (it.kind === 'step') return 'every ' + it.step + ' days of the week from ' + EN_DOW[it.a];
      return '';
    });
    const monTxt = !monR ? '' : fullStep(mon, 'mon') ? 'every ' + mon.items[0].step + ' months' : enList(mon.items.map(function (it) {
      if (it.kind === 'single') return EN_MON[it.a - 1];
      if (it.kind === 'range') return EN_MON[it.a - 1] + ' through ' + EN_MON[it.b - 1];
      return 'every ' + it.step + ' months from ' + EN_MON[it.a - 1];
    }));
    if (monS && monS.length === 1 && domS && !dowR) return 'on ' + EN_MON[monS[0] - 1] + ' ' + enList(domS.map(String));
    const segs = [];
    const ofMonth = monR ? '' : ' of every month';
    if (dd.length) segs.push((dom.items[0].kind === 'step' ? '' : 'on ') + enList(dd) + (dom.items.every(function (it) { return it.kind === 'step'; }) ? ' of the month' : ofMonth));
    if (ww.length) {
      const one = dow.items.length === 1 && dow.items[0].kind === 'range';
      segs.push((dd.length ? 'or ' : '') + (one ? enList(ww) : 'on ' + enList(ww) + (dowInMonth ? ofMonth : '')));
    }
    if (monR) segs.push((segs.length ? '' : 'every day, ') + (fullStep(mon, 'mon') ? monTxt : 'in ' + monTxt));
    if (!segs.length) return 'every day';
    return segs.join(', ');
  }

  // → { zh, en }
  function cronDescribe(parsed) {
    const F = parsed.fields;
    const yearZh = F.year.any ? '' : '（仅 ' + F.year.raw.replace(/-/g, '–') + ' 年）';
    const yearEn = F.year.any ? '' : ' (' + F.year.raw.replace(/-/g, '–') + ' only)';
    const tz = describeTime(F, true), dz = describeDays(F, true);
    const freq = /^每/.test(tz);
    let zh = dz === '每天' && freq ? tz : dz + (freq ? '，' : ' ') + tz;
    const te = describeTime(F, false), de = describeDays(F, false);
    let en = te + (de === 'every day' && !/^at \d/.test(te) ? '' : ', ' + de);
    en = en.charAt(0).toUpperCase() + en.slice(1);
    return { zh: (zh + yearZh).replace(/\s+/g, ' ').trim(), en: (en + yearEn).replace(/\s+/g, ' ').trim() };
  }

  /* ---------- color ---------- */
  const NAMED = 'aliceblue:f0f8ff,antiquewhite:faebd7,aqua:00ffff,aquamarine:7fffd4,azure:f0ffff,beige:f5f5dc,bisque:ffe4c4,black:000000,blanchedalmond:ffebcd,blue:0000ff,blueviolet:8a2be2,brown:a52a2a,burlywood:deb887,cadetblue:5f9ea0,chartreuse:7fff00,chocolate:d2691e,coral:ff7f50,cornflowerblue:6495ed,cornsilk:fff8dc,crimson:dc143c,cyan:00ffff,darkblue:00008b,darkcyan:008b8b,darkgoldenrod:b8860b,darkgray:a9a9a9,darkgreen:006400,darkgrey:a9a9a9,darkkhaki:bdb76b,darkmagenta:8b008b,darkolivegreen:556b2f,darkorange:ff8c00,darkorchid:9932cc,darkred:8b0000,darksalmon:e9967a,darkseagreen:8fbc8f,darkslateblue:483d8b,darkslategray:2f4f4f,darkslategrey:2f4f4f,darkturquoise:00ced1,darkviolet:9400d3,deeppink:ff1493,deepskyblue:00bfff,dimgray:696969,dimgrey:696969,dodgerblue:1e90ff,firebrick:b22222,floralwhite:fffaf0,forestgreen:228b22,fuchsia:ff00ff,gainsboro:dcdcdc,ghostwhite:f8f8ff,gold:ffd700,goldenrod:daa520,gray:808080,green:008000,greenyellow:adff2f,grey:808080,honeydew:f0fff0,hotpink:ff69b4,indianred:cd5c5c,indigo:4b0082,ivory:fffff0,khaki:f0e68c,lavender:e6e6fa,lavenderblush:fff0f5,lawngreen:7cfc00,lemonchiffon:fffacd,lightblue:add8e6,lightcoral:f08080,lightcyan:e0ffff,lightgoldenrodyellow:fafad2,lightgray:d3d3d3,lightgreen:90ee90,lightgrey:d3d3d3,lightpink:ffb6c1,lightsalmon:ffa07a,lightseagreen:20b2aa,lightskyblue:87cefa,lightslategray:778899,lightslategrey:778899,lightsteelblue:b0c4de,lightyellow:ffffe0,lime:00ff00,limegreen:32cd32,linen:faf0e6,magenta:ff00ff,maroon:800000,mediumaquamarine:66cdaa,mediumblue:0000cd,mediumorchid:ba55d3,mediumpurple:9370db,mediumseagreen:3cb371,mediumslateblue:7b68ee,mediumspringgreen:00fa9a,mediumturquoise:48d1cc,mediumvioletred:c71585,midnightblue:191970,mintcream:f5fffa,mistyrose:ffe4e1,moccasin:ffe4b5,navajowhite:ffdead,navy:000080,oldlace:fdf5e6,olive:808000,olivedrab:6b8e23,orange:ffa500,orangered:ff4500,orchid:da70d6,palegoldenrod:eee8aa,palegreen:98fb98,paleturquoise:afeeee,palevioletred:db7093,papayawhip:ffefd5,peachpuff:ffdab9,peru:cd853f,pink:ffc0cb,plum:dda0dd,powderblue:b0e0e6,purple:800080,rebeccapurple:663399,red:ff0000,rosybrown:bc8f8f,royalblue:4169e1,saddlebrown:8b4513,salmon:fa8072,sandybrown:f4a460,seagreen:2e8b57,seashell:fff5ee,sienna:a0522d,silver:c0c0c0,skyblue:87ceeb,slateblue:6a5acd,slategray:708090,slategrey:708090,snow:fffafa,springgreen:00ff7f,steelblue:4682b4,tan:d2b48c,teal:008080,thistle:d8bfd8,tomato:ff6347,turquoise:40e0d0,violet:ee82ee,wheat:f5deb3,white:ffffff,whitesmoke:f5f5f5,yellow:ffff00,yellowgreen:9acd32';
  let namedMap = null;
  function named(name) {
    if (!namedMap) {
      namedMap = {};
      for (const kv of NAMED.split(',')) { const p = kv.split(':'); namedMap[p[0]] = p[1]; }
    }
    return namedMap[name] || null;
  }
  function clamp01(x) { return x < 0 ? 0 : x > 1 ? 1 : x; }
  function round(x, d) { const f = Math.pow(10, d || 0); return Math.round(x * f) / f; }
  function lin(c) { return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); }
  function gam(c) { return c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055; }
  // sRGB 0..1 → OKLab (Björn Ottosson)
  function rgbToOklab(r, g, b) {
    const R = lin(r), G = lin(g), B = lin(b);
    const l = Math.cbrt(0.4122214708 * R + 0.5363325363 * G + 0.0514459929 * B);
    const m = Math.cbrt(0.2119034982 * R + 0.6806995451 * G + 0.1073969566 * B);
    const s = Math.cbrt(0.0883024619 * R + 0.2817188376 * G + 0.6299787005 * B);
    return [0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s, 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s];
  }
  // OKLab → sRGB 0..1, unclamped (out of gamut when outside 0..1)
  function oklabToRgb(L, a, b) {
    const l = Math.pow(L + 0.3963377774 * a + 0.2158037573 * b, 3);
    const m = Math.pow(L - 0.1055613458 * a - 0.0638541728 * b, 3);
    const s = Math.pow(L - 0.0894841775 * a - 1.2914855480 * b, 3);
    return [gam(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s), gam(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s), gam(-0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s)];
  }
  function inGamut(rgb) { return rgb.every(function (c) { return c >= -0.0005 && c <= 1.0005; }); }
  // OKLCH → sRGB, lowering chroma (same lightness and hue) until it fits, as CSS Color 4 suggests.
  function oklchToRgbMapped(L, C, H) {
    const hr = H * Math.PI / 180;
    let rgb = oklabToRgb(L, C * Math.cos(hr), C * Math.sin(hr));
    if (inGamut(rgb)) return { rgb: rgb.map(clamp01), mapped: false };
    if (L >= 1) return { rgb: [1, 1, 1], mapped: true };
    if (L <= 0) return { rgb: [0, 0, 0], mapped: true };
    let lo = 0, hi = C;
    for (let k = 0; k < 24; k++) {
      const mid = (lo + hi) / 2;
      const t = oklabToRgb(L, mid * Math.cos(hr), mid * Math.sin(hr));
      if (inGamut(t)) { lo = mid; rgb = t; } else hi = mid;
    }
    rgb = oklabToRgb(L, lo * Math.cos(hr), lo * Math.sin(hr));
    return { rgb: rgb.map(clamp01), mapped: true };
  }
  function rgbToHsl(r, g, b) {
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
    const l = (mx + mn) / 2;
    let h = 0, s = 0;
    if (d > 1e-9) {
      s = d / (1 - Math.abs(2 * l - 1));
      if (mx === r) h = ((g - b) / d) % 6;
      else if (mx === g) h = (b - r) / d + 2;
      else h = (r - g) / d + 4;
      h *= 60;
      if (h < 0) h += 360;
    }
    return [h, s, l];
  }
  function hslToRgb(h, s, l) {
    h = ((h % 360) + 360) % 360;
    const c = (1 - Math.abs(2 * l - 1)) * s, x = c * (1 - Math.abs((h / 60) % 2 - 1)), m = l - c / 2;
    let r = 0, g = 0, b = 0;
    if (h < 60) { r = c; g = x; } else if (h < 120) { r = x; g = c; } else if (h < 180) { g = c; b = x; }
    else if (h < 240) { g = x; b = c; } else if (h < 300) { r = x; b = c; } else { r = c; b = x; }
    return [r + m, g + m, b + m];
  }
  function rgbToHsv(r, g, b) {
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
    const h = rgbToHsl(r, g, b)[0];
    return [h, mx ? d / mx : 0, mx];
  }
  function hwbToRgb(h, w, bl) {
    if (w + bl >= 1) { const g = w / (w + bl); return [g, g, g]; }
    const rgb = hslToRgb(h, 1, 0.5);
    return rgb.map(function (c) { return c * (1 - w - bl) + w; });
  }

  // CSS number / percentage / angle tokens
  function cssNum(tok, pctScale) {
    const t = String(tok).trim().toLowerCase();
    if (t === 'none') return 0;
    const m = /^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)(%|deg|grad|rad|turn)?$/.exec(t);
    if (!m) return NaN;
    const v = Number(m[1]);
    if (m[2] === '%') return v / 100 * (pctScale === undefined ? 1 : pctScale);
    if (m[2] === 'grad') return v * 0.9;
    if (m[2] === 'rad') return v * 180 / Math.PI;
    if (m[2] === 'turn') return v * 360;
    return v;
  }
  // Any CSS color we know → { ok, rgb: [r,g,b] 0..1, alpha, from, mapped } | { ok: false, error }
  function parseColor(input) {
    let s = String(input == null ? '' : input).trim().toLowerCase().replace(/;$/, '');
    if (!s) return { ok: false, error: 'empty' };
    if (s === 'transparent') return { ok: true, rgb: [0, 0, 0], alpha: 0, from: 'named' };
    const nm = named(s.replace(/\s+/g, ''));
    if (nm) s = '#' + nm;
    let m = /^#?([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(s);
    if (m && (s[0] === '#' || /^[0-9a-f]{6}$|^[0-9a-f]{8}$/.test(s))) {
      let h = m[1];
      if (h.length <= 4) h = h.split('').map(function (c) { return c + c; }).join('');
      const v = [0, 2, 4, 6].map(function (i) { return i < h.length ? parseInt(h.substr(i, 2), 16) / 255 : 1; });
      return { ok: true, rgb: v.slice(0, 3), alpha: v[3], from: nm ? 'named' : 'hex' };
    }
    m = /^(rgba?|hsla?|hwb|oklch|oklab|lch|lab)\(\s*([^)]*)\)$/.exec(s);
    if (!m) {
      // bare "255, 0, 0" / "255 0 0" triples read as RGB
      const t = /^(\d{1,3})[\s,]+(\d{1,3})[\s,]+(\d{1,3})$/.exec(s);
      if (t && [t[1], t[2], t[3]].every(function (x) { return Number(x) <= 255; })) return { ok: true, rgb: [t[1] / 255, t[2] / 255, t[3] / 255], alpha: 1, from: 'rgb' };
      return { ok: false, error: 'unrecognized' };
    }
    const fn = m[1];
    let body = m[2].trim(), alphaTok = null;
    if (body.indexOf('/') >= 0) { const p = body.split('/'); body = p[0].trim(); alphaTok = p[1].trim(); }
    let args = body.indexOf(',') >= 0 ? body.split(',').map(function (x) { return x.trim(); }) : body.split(/\s+/);
    if (args.length === 4 && alphaTok === null) { alphaTok = args[3]; args = args.slice(0, 3); }
    if (args.length !== 3) return { ok: false, error: 'args' };
    let alpha = 1;
    if (alphaTok !== null) { alpha = cssNum(alphaTok); if (isNaN(alpha)) return { ok: false, error: 'args' }; alpha = clamp01(alpha); }
    if (fn === 'rgb' || fn === 'rgba') {
      const v = args.map(function (a) { return /%$/.test(a) ? cssNum(a) : cssNum(a) / 255; });
      if (v.some(isNaN)) return { ok: false, error: 'args' };
      return { ok: true, rgb: v.map(clamp01), alpha: alpha, from: 'rgb' };
    }
    if (fn === 'hsl' || fn === 'hsla' || fn === 'hwb') {
      const h = cssNum(args[0]);
      const a = /%$/.test(args[1]) ? cssNum(args[1]) : cssNum(args[1]) / 100;
      const b = /%$/.test(args[2]) ? cssNum(args[2]) : cssNum(args[2]) / 100;
      if ([h, a, b].some(isNaN)) return { ok: false, error: 'args' };
      const rgb = fn === 'hwb' ? hwbToRgb(h, clamp01(a), clamp01(b)) : hslToRgb(h, clamp01(a), clamp01(b));
      return { ok: true, rgb: rgb.map(clamp01), alpha: alpha, from: fn === 'hwb' ? 'hwb' : 'hsl' };
    }
    if (fn === 'oklch' || fn === 'oklab') {
      const L = /%$/.test(args[0]) ? cssNum(args[0]) : cssNum(args[0]);
      if (isNaN(L)) return { ok: false, error: 'args' };
      if (fn === 'oklch') {
        const C = /%$/.test(args[1]) ? cssNum(args[1], 0.4) : cssNum(args[1]);
        const H = cssNum(args[2]);
        if (isNaN(C) || isNaN(H)) return { ok: false, error: 'args' };
        const r = oklchToRgbMapped(clamp01(L), Math.max(0, C), H);
        return { ok: true, rgb: r.rgb, alpha: alpha, from: 'oklch', mapped: r.mapped, exact: { L: clamp01(L), C: Math.max(0, C), H: ((H % 360) + 360) % 360 } };
      }
      const A = /%$/.test(args[1]) ? cssNum(args[1], 0.4) : cssNum(args[1]);
      const B = /%$/.test(args[2]) ? cssNum(args[2], 0.4) : cssNum(args[2]);
      if (isNaN(A) || isNaN(B)) return { ok: false, error: 'args' };
      const C = Math.sqrt(A * A + B * B), H = Math.atan2(B, A) * 180 / Math.PI;
      const r = oklchToRgbMapped(clamp01(L), C, H);
      return { ok: true, rgb: r.rgb, alpha: alpha, from: 'oklab', mapped: r.mapped };
    }
    return { ok: false, error: 'unsupported', fn: fn };
  }

  function hex2(v) { const h = Math.round(clamp01(v) * 255).toString(16); return h.length < 2 ? '0' + h : h; }
  function fmtNum(x, d) { const v = round(x, d); return String(Object.is(v, -0) ? 0 : v); }
  // Every notation of one color → { hex, rgb, hsl, hsv, oklch, oklab, … }
  function colorFormats(c) {
    const r = c.rgb[0], g = c.rgb[1], b = c.rgb[2], a = c.alpha === undefined ? 1 : c.alpha;
    const A = a < 1 ? ' / ' + fmtNum(a, 3) : '';
    const R = Math.round(r * 255), G = Math.round(g * 255), B = Math.round(b * 255);
    const hsl = rgbToHsl(r, g, b), hsv = rgbToHsv(r, g, b);
    const lab = rgbToOklab(r, g, b);
    let C = Math.sqrt(lab[1] * lab[1] + lab[2] * lab[2]), H = Math.atan2(lab[2], lab[1]) * 180 / Math.PI;
    if (H < 0) H += 360;
    if (C < 0.0002) { C = 0; H = 0; }
    let L = lab[0], Cs = C, Hs = H;
    if (c.exact) { L = c.exact.L; Cs = c.exact.C; Hs = c.exact.H; }
    return {
      hex: '#' + hex2(r) + hex2(g) + hex2(b) + (a < 1 ? hex2(a) : ''),
      rgb: 'rgb(' + R + ' ' + G + ' ' + B + A + ')',
      rgbLegacy: a < 1 ? 'rgba(' + R + ', ' + G + ', ' + B + ', ' + fmtNum(a, 3) + ')' : 'rgb(' + R + ', ' + G + ', ' + B + ')',
      hsl: 'hsl(' + fmtNum(hsl[0], 1) + ' ' + fmtNum(hsl[1] * 100, 1) + '% ' + fmtNum(hsl[2] * 100, 1) + '%' + A + ')',
      hsv: 'hsv(' + fmtNum(hsv[0], 1) + ', ' + fmtNum(hsv[1] * 100, 1) + '%, ' + fmtNum(hsv[2] * 100, 1) + '%)',
      oklch: 'oklch(' + fmtNum(L * 100, 2) + '% ' + fmtNum(Cs, 4) + ' ' + fmtNum(Hs, 2) + A + ')',
      oklab: 'oklab(' + fmtNum(lab[0] * 100, 2) + '% ' + fmtNum(lab[1], 4) + ' ' + fmtNum(lab[2], 4) + A + ')',
      values: { r: R, g: G, b: B, alpha: round(a, 3), h: round(hsl[0], 2), s: round(hsl[1] * 100, 2), l: round(hsl[2] * 100, 2), L: round(L, 4), C: round(Cs, 4), H: round(Hs, 2) }
    };
  }
  // WCAG 2.x relative luminance of sRGB 0..1
  function luminance(rgb) { return 0.2126 * lin(rgb[0]) + 0.7152 * lin(rgb[1]) + 0.0722 * lin(rgb[2]); }
  // A translucent color laid over an opaque one
  function over(fg, a, bg) { return [0, 1, 2].map(function (i) { return fg[i] * a + bg[i] * (1 - a); }); }
  // Contrast of a foreground (text) on a background → ratio and the WCAG 2.x levels it passes
  function contrast(fgC, bgC) {
    let bg = bgC.rgb;
    if (bgC.alpha !== undefined && bgC.alpha < 1) bg = over(bg, bgC.alpha, [1, 1, 1]); // a see-through background is judged on white
    const fg = fgC.alpha !== undefined && fgC.alpha < 1 ? over(fgC.rgb, fgC.alpha, bg) : fgC.rgb;
    const l1 = luminance(fg), l2 = luminance(bg);
    const ratio = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
    const r = Math.floor(ratio * 100) / 100; // WCAG: never round up to a pass
    return {
      ratio: r,
      aa: ratio >= 4.5, aaLarge: ratio >= 3, aaa: ratio >= 7, aaaLarge: ratio >= 4.5, ui: ratio >= 3,
      bgTranslucent: bgC.alpha !== undefined && bgC.alpha < 1
    };
  }
  // The foreground nudged in OKLCH lightness (hue and chroma kept) until it reaches `target` on bg;
  // the nearer of the lighter and the darker answer. null when neither direction gets there.
  function fixContrast(fgC, bgC, target) {
    const lab = rgbToOklab(fgC.rgb[0], fgC.rgb[1], fgC.rgb[2]);
    let C = Math.sqrt(lab[1] * lab[1] + lab[2] * lab[2]);
    const H = Math.atan2(lab[2], lab[1]) * 180 / Math.PI;
    if (C < 0.0005) C = 0; // a gray stays gray
    const L0 = lab[0];
    const A = fgC.alpha === undefined ? 1 : fgC.alpha;
    function at(L) { return { rgb: oklchToRgbMapped(L, C, H).rgb.map(function (c) { return Math.round(c * 255) / 255; }), alpha: A }; }
    function ok(L) { return contrast(at(L), bgC).ratio >= target; }
    const out = [];
    for (const dir of [-1, 1]) {
      const end = dir < 0 ? 0 : 1;
      if (!ok(end)) continue;
      let lo = L0, hi = end; // lo fails (or is the start), hi passes
      if (ok(L0)) return { rgb: fgC.rgb, alpha: A, L: L0, already: true };
      for (let k = 0; k < 30; k++) { const mid = (lo + hi) / 2; if (ok(mid)) hi = mid; else lo = mid; }
      out.push({ L: hi, d: Math.abs(hi - L0) });
    }
    if (!out.length) return null;
    out.sort(function (a, b) { return a.d - b.d; });
    const best = at(out[0].L);
    return { rgb: best.rgb, alpha: A, L: out[0].L, lighter: out[0].L > L0 };
  }

  return {
    lineCol: lineCol, JSON_ERR: JSON_ERR, jsonErrText: jsonErrText, errContext: errContext, reErrZh: reErrZh, scanJson: scanJson, jsonTryParse: jsonTryParse, jsonPretty: jsonPretty, jsonMinify: jsonMinify,
    jsonSortDeep: jsonSortDeep, summarize: summarize, innerJson: innerJson, jsonDiff: jsonDiff, shortVal: shortVal, diffReport: diffReport,
    parseRegexLiteral: parseRegexLiteral, advanceIndex: advanceIndex, reFindAll: reFindAll, reRisk: reRisk, reReplace: reReplace, reHighlight: reHighlight,
    utf8: utf8, bytesToB64: bytesToB64, bytesToHex: bytesToHex, b64ToBytes: b64ToBytes,
    b64Encode: b64Encode, b64Decode: b64Decode, urlEncode: urlEncode, urlDecode: urlDecode, parseUrl: parseUrl, paramsToObject: paramsToObject,
    jwtDecode: jwtDecode,
    fmtLocal: fmtLocal, fmtUTC: fmtUTC, isoUTC: isoUTC, fmtLocalInput: fmtLocalInput, fmtOffset: fmtOffset, weekday: weekday,
    parseTsInput: parseTsInput, fromLocalInput: fromLocalInput, relTime: relTime,
    convertCase: convertCase, jsonEscape: jsonEscape, jsonUnescape: jsonUnescape, htmlEscape: htmlEscape, htmlUnescape: htmlUnescape,
    unicodeEscape: unicodeEscape, unicodeUnescape: unicodeUnescape, textStats: textStats,
    localZone: localZone, validZone: validZone, wallOf: wallOf, instantOf: instantOf, fmtZoned: fmtZoned, fmtOff: fmtOff,
    parseColor: parseColor, colorFormats: colorFormats, contrast: contrast, fixContrast: fixContrast, luminance: luminance,
    cronParse: cronParse, cronNext: cronNext, cronDescribe: cronDescribe,
    md5: md5, sha1: sha1, sha256: sha256, sha384: sha384, sha512: sha512, hmac: hmac, digest: digest, HASHES: HASHES, hexToBytes: hexToBytes, decodeUtf8: decodeUtf8, uuid4: uuid4, uuid7: uuid7
  };
})();

const MAX_TEXT = 200000;      // longest text a tool reads
const MAX_OUT = 40000;        // longest text a tool hands back in one field

function str(v) { return v === null || v === undefined ? '' : String(v); }
function cut(s, n) {
  s = str(s);
  return s.length > n ? s.slice(0, n) + '…' : s;
}
function fail(code, zh, en, extra) {
  const o = { ok: false, error: code, reason: zh, reason_en: en };
  if (extra) for (const k in extra) o[k] = extra[k];
  return o;
}
function needText(args, name) {
  const v = args && args[name];
  if (v === undefined || v === null) return null;
  return typeof v === 'string' ? v : (typeof v === 'object' ? JSON.stringify(v) : String(v));
}
function zoneOf(args) {
  const tz = str(args && args.timezone).trim();
  if (!tz || tz.toLowerCase() === 'local') return { tz: '', name: CORE.localZone() || 'local' };
  if (/^utc$|^gmt$|^z$/i.test(tz)) return { tz: 'UTC', name: 'UTC' };
  if (!CORE.validZone(tz)) return { error: tz };
  return { tz: tz, name: tz };
}
const WD3 = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
function when(ms, tz, withMs) {
  const f = CORE.fmtZoned(ms, tz, withMs);
  return f.text + ' ' + WD3[f.wd] + ' ' + f.offset;
}
function badZone(z) {
  return fail('bad_timezone', '不认识的时区：' + z.error + '（请用 IANA 名称，如 Asia/Shanghai、America/New_York、UTC）',
    'Unknown time zone ' + z.error + ' (use an IANA name such as Asia/Shanghai, America/New_York or UTC)');
}

/* ---------------- json_check ---------------- */
export async function jsonCheck(args) {
  const text = needText(args, 'text');
  if (text === null || !text.trim()) return fail('empty', '没有收到 JSON 文本（参数 text）', 'No JSON text given (argument text)');
  if (text.length > MAX_TEXT * 5) return fail('too_long', 'JSON 太长（超过 100 万字符）', 'JSON is too long (over 1,000,000 characters)');
  const mode = ['validate', 'format', 'minify', 'sort'].indexOf(args.mode) >= 0 ? args.mode : 'validate';
  const indent = args.indent === 4 || args.indent === '4' ? 4 : args.indent === 'tab' ? 'tab' : 2;
  const r = CORE.jsonTryParse(text);
  if (!r.ok) {
    const e = r.error;
    const t = CORE.jsonErrText(e);
    const out = {
      valid: false,
      error: { line: e.line, col: e.col, reason: '第 ' + e.line + ' 行第 ' + e.col + ' 列：' + t[0], reason_en: 'line ' + e.line + ', column ' + e.col + ': ' + t[1] }
    };
    const ctx = CORE.errContext(text, e.line, e.col);
    if (ctx) { out.error.near = ctx.text; out.error.caret = ctx.caret; }
    if (['singleQuote', 'comment', 'trailingComma'].indexOf(e.code) >= 0) out.hint = '看起来像 JSON5 / JS 对象字面量，不是严格 JSON / looks like JSON5 or a JS object literal, not strict JSON';
    return out;
  }
  const sum = CORE.summarize(r.value);
  const out = { valid: true, type: sum.type };
  if (sum.count !== undefined) out[sum.type === 'string' ? 'length' : sum.type === 'array' ? 'items' : 'keys'] = sum.count;
  if (sum.depth !== undefined) out.depth = sum.depth;
  if (r.dupCount) {
    out.duplicate_keys = r.dups.slice(0, 20).map(function (d) { return { key: d.key, line: d.line, col: d.col }; });
    out.duplicate_count = r.dupCount;
    out.warning = '有重复的键：JSON.parse 只保留最后一个 / duplicate keys: parsers keep only the last one';
  }
  if (r.bigCount) {
    out.unsafe_integers = r.bigs.slice(0, 10).map(function (b) { return { literal: b.tok, parsed_as: b.as, line: b.line }; });
    out.unsafe_integer_count = r.bigCount;
  }
  if (CORE.innerJson(r.value)) out.note = '值本身是一段 JSON 字符串（双重编码）/ the value is itself a JSON string (double-encoded)';
  if (mode !== 'validate') {
    let s;
    if (mode === 'minify') s = CORE.jsonMinify(r.value);
    else if (mode === 'sort') s = CORE.jsonPretty(CORE.jsonSortDeep(r.value), indent);
    else s = CORE.jsonPretty(r.value, indent);
    out.output = s.length > MAX_OUT ? s.slice(0, MAX_OUT) : s;
    if (s.length > MAX_OUT) { out.output_truncated = true; out.output_length = s.length; }
    if (r.bigCount) out.output_note = '超过 2^53 的整数在输出里已被 JSON.parse 改写 / integers above 2^53 were rounded in the output';
  }
  const other = needText(args, 'compare_with');
  if (other !== null && other.trim()) {
    const B = CORE.jsonTryParse(other);
    if (!B.ok) {
      const t = CORE.jsonErrText(B.error);
      out.compare = { valid: false, reason: 'compare_with 第 ' + B.error.line + ' 行第 ' + B.error.col + ' 列：' + t[0], reason_en: 'compare_with line ' + B.error.line + ', column ' + B.error.col + ': ' + t[1] };
    } else {
      const ops = CORE.jsonDiff(r.value, B.value);
      let add = 0, del = 0, chg = 0;
      for (const op of ops) { if (op.kind === 'add') add++; else if (op.kind === 'remove') del++; else chg++; }
      out.compare = { same: !ops.length, differences: ops.length, added: add, removed: del, changed: chg };
      if (ops.length) {
        out.compare.diff = CORE.diffReport(ops.slice(0, 200)).split('\n');
        if (ops.length > 200) out.compare.diff_truncated = true;
      }
    }
  }
  return out;
}

/* ---------------- regex_test ---------------- */
export async function regexTest(args) {
  let pattern = str(args && args.pattern);
  let flags = str(args && args.flags).trim();
  if (!pattern) return fail('empty', '没有收到正则（参数 pattern）', 'No pattern given');
  const lit = CORE.parseRegexLiteral(pattern);
  if (lit && !flags) { pattern = lit.pattern; flags = lit.flags; }
  if (pattern.length > 5000) return fail('too_long', '正则太长（超过 5000 字符）', 'Pattern is too long (over 5,000 characters)');
  let text = needText(args, 'text');
  if (text === null) text = '';
  let textCut = false;
  if (text.length > MAX_TEXT) { text = text.slice(0, MAX_TEXT); textCut = true; }
  try { new RegExp(pattern, flags); } catch (e) {
    const msg = e && e.message ? e.message : String(e);
    return { valid: false, error: msg, reason: reErr(msg) };
  }
  const risk = CORE.reRisk(pattern, flags);
  const out = { valid: true, pattern: pattern, flags: flags };
  if (risk) {
    out.redos_risk = {
      group: risk.snippet, at: risk.at,
      reason: '嵌套量词：分组 ' + risk.snippet + ' 内部有无上限的量词，整体又被重复，匹配失败时可能指数级回溯（ReDoS）。可把内层改成不重叠的写法，或去掉外层重复。',
      reason_en: 'Nested quantifier: the group ' + risk.snippet + ' holds an unbounded quantifier and is itself repeated, so a near-miss can backtrack exponentially (ReDoS). Make the inner part unambiguous or drop the outer repetition.'
    };
    if (!args.allow_risky) {
      out.ran = false;
      out.note = '为避免卡死，没有执行匹配；确认要跑可传 allow_risky: true（只测前 2000 字符）/ not run to avoid a hang; pass allow_risky: true to run it on the first 2,000 characters';
      return out;
    }
    if (text.length > 2000) { text = text.slice(0, 2000); textCut = true; }
  }
  const max = Math.max(1, Math.min(200, Number(args.max_matches) || 20));
  const r = CORE.reFindAll(pattern, flags, text, max, 3000);
  out.count = r.matches.length;
  if (r.truncated) out.more = true;
  if (r.timedOut) out.timed_out = true;
  if (textCut) out.text_truncated = true;
  out.matches = r.matches.map(function (m) {
    const o = { index: m.index, end: m.end, text: cut(m.text, 300) };
    if (m.groups.length) o.groups = m.groups.map(function (g) { return g === null ? null : cut(g, 200); });
    if (m.named && m.named.length) { o.named = {}; for (const p of m.named) o.named[p[0]] = p[1] === null ? null : cut(p[1], 200); }
    if (m.indices) o.indices = m.indices;
    return o;
  });
  if (!r.global && r.matches.length) out.note = '未带 g 标志：String.prototype.replace / match 只处理第一处；这里仍列出全部匹配 / no g flag: replace() and match() only touch the first match; all matches are listed anyway';
  if (args.replace !== undefined && args.replace !== null) {
    const rr = CORE.reReplace(pattern, flags, text, str(args.replace));
    if (rr.ok) {
      out.replaced = rr.result.length > MAX_OUT ? rr.result.slice(0, MAX_OUT) : rr.result;
      if (rr.result.length > MAX_OUT) out.replaced_truncated = true;
      out.replace_count = r.global ? r.matches.length + (r.truncated ? '+' : '') : Math.min(1, r.matches.length);
    }
  }
  return out;
}
function reErr(msg) { return CORE.reErrZh(msg); }

/* ---------------- jwt_decode ---------------- */
export async function jwtDecode(args) {
  const token = str(args && args.token);
  if (!token.trim()) return fail('empty', '没有收到 JWT（参数 token）', 'No token given');
  const z = zoneOf(args);
  if (z.error) return badZone(z);
  const r = CORE.jwtDecode(token);
  if (!r.ok) {
    const M = {
      jwe: ['这是 JWE（5 段，加密的 JWT），没有密钥无法解码', 'This is a JWE (5 parts, encrypted); it cannot be decoded without the key'],
      shape: ['不是 JWT：应为 header.payload.signature 三段', 'Not a JWT: expected header.payload.signature'],
      base64: ['header 或 payload 不是有效的 base64url', 'The header or payload is not valid base64url'],
      utf8: ['header 或 payload 解码后不是 UTF-8 文本', 'The header or payload is not UTF-8 text'],
      json: ['header 或 payload 不是 JSON', 'The header or payload is not JSON']
    }[r.error] || ['无法解码', 'Cannot decode'];
    return fail('invalid_jwt', M[0], M[1]);
  }
  const now = Date.now();
  const out = { header: r.header, payload: r.payload, signature_verified: false, signature_bytes: r.sigBytes, timezone: z.name };
  const alg = r.header && typeof r.header.alg === 'string' ? r.header.alg : '';
  const warnings = [];
  if (alg.toLowerCase() === 'none') warnings.push('alg 为 none：未签名，任何人都能伪造 / alg is none: unsigned, anyone can forge it');
  if (!r.sigBytes && alg.toLowerCase() !== 'none') warnings.push('签名段为空 / empty signature');
  const p = r.payload && typeof r.payload === 'object' ? r.payload : {};
  const claims = {};
  for (const k of ['exp', 'nbf', 'iat', 'auth_time']) {
    const v = p[k];
    if (v === undefined) continue;
    if (typeof v !== 'number' || !isFinite(v)) { warnings.push(k + ' 不是数字（应为 Unix 秒）/ ' + k + ' is not a number (should be Unix seconds)'); continue; }
    let sec = v, ms = v * 1000;
    if (Math.abs(v) > 1e11) { ms = v; sec = v / 1000; warnings.push(k + ' 看起来是毫秒，按标准应为秒 / ' + k + ' looks like milliseconds; the standard uses seconds'); }
    if (Math.abs(ms) > 8.64e15) continue;
    const c = { unix: sec, utc: CORE.isoUTC(ms), local: when(ms, z.tz), relative: CORE.relTime(ms, now, false) };
    if (k === 'exp') c.expired = ms <= now;
    if (k === 'nbf') c.active = ms <= now;
    if (k === 'iat' && ms > now + 60000) warnings.push('iat 在未来 / iat is in the future');
    claims[k] = c;
  }
  out.claims = claims;
  if (claims.exp && claims.iat && p.exp > p.iat) out.lifetime = CORE.relTime(p.exp * 1000, p.iat * 1000, false).replace(/^in /, '');
  if (claims.exp) out.status = claims.exp.expired ? 'expired' : (claims.nbf && !claims.nbf.active ? 'not_yet_valid' : 'not_expired');
  if (warnings.length) out.warnings = warnings;
  out.note = '只解码，不验证签名；不要据此信任令牌内容 / decoded only, signature NOT verified';
  return out;
}

/* ---------------- hash ---------------- */
export async function hash(args) {
  const raw = needText(args, 'text');
  if (raw === null) return fail('empty', '没有收到文本（参数 text）', 'No text given');
  const inEnc = str(args.input_encoding || 'utf8').toLowerCase().replace(/[^a-z0-9]/g, '');
  let bytes;
  if (inEnc === 'hex') bytes = CORE.hexToBytes(raw);
  else if (inEnc === 'base64' || inEnc === 'base64url') bytes = CORE.b64ToBytes(raw);
  else bytes = CORE.utf8(raw);
  if (!bytes) return fail('bad_input', 'text 不是有效的 ' + inEnc, 'text is not valid ' + inEnc);
  if (bytes.length > 20 * 1024 * 1024) return fail('too_long', '输入超过 20 MB', 'Input is over 20 MB');
  let algs = args.algorithms;
  if (typeof algs === 'string') algs = algs.split(/[\s,]+/);
  if (!Array.isArray(algs) || !algs.length) algs = ['md5', 'sha1', 'sha256', 'sha512'];
  const enc = args.encoding === 'base64' ? 'base64' : args.encoding === 'HEX' ? 'HEX' : 'hex';
  let key = null;
  if (args.key !== undefined && args.key !== null && str(args.key) !== '') {
    const kEnc = str(args.key_encoding || 'utf8').toLowerCase();
    key = kEnc === 'hex' ? CORE.hexToBytes(args.key) : kEnc === 'base64' ? CORE.b64ToBytes(args.key) : CORE.utf8(str(args.key));
    if (!key) return fail('bad_key', 'key 不是有效的 ' + kEnc, 'key is not valid ' + kEnc);
  }
  const out = { bytes: bytes.length, encoding: enc };
  if (key) out.hmac = true;
  const res = {};
  for (const a of algs) {
    const name = str(a).toLowerCase().replace(/[^a-z0-9]/g, '');
    if (!CORE.HASHES[name]) { (out.unknown = out.unknown || []).push(str(a)); continue; }
    const d = key ? CORE.hmac(name, key, bytes) : CORE.digest(name, bytes);
    const v = enc === 'base64' ? CORE.bytesToB64(d) : enc === 'HEX' ? CORE.bytesToHex(d).toUpperCase() : CORE.bytesToHex(d);
    res[(key ? 'hmac_' : '') + name] = v;
  }
  out.digests = res;
  if (out.unknown) out.note = '支持 md5 / sha1 / sha256 / sha384 / sha512 / supported: md5, sha1, sha256, sha384, sha512';
  return out;
}

/* ---------------- encode ---------------- */
export async function encode(args) {
  const text = needText(args, 'text');
  if (text === null) return fail('empty', '没有收到文本（参数 text）', 'No text given');
  if (text.length > MAX_TEXT * 5) return fail('too_long', '文本超过 100 万字符', 'Text is over 1,000,000 characters');
  const scheme = str(args.scheme || 'base64').toLowerCase().replace(/[^a-z0-9_]/g, '');
  const dec = str(args.direction || 'encode').toLowerCase().indexOf('de') === 0;
  let output, extra = {};
  switch (scheme) {
    case 'base64':
    case 'base64url': {
      if (!dec) { output = CORE.b64Encode(text, scheme === 'base64url'); break; }
      const r = CORE.b64Decode(text);
      if (!r.ok) return fail('invalid', '不是有效的 Base64（只允许 A–Z a–z 0–9 + / - _ 和结尾的 =）', 'Not valid Base64');
      if (r.binary) { output = r.hex; extra = { binary: true, bytes: r.size, note: '不是 UTF-8 文本，按十六进制给出 / not UTF-8 text, given as hex' + (r.cut ? '（只给前 4096 字节 / first 4096 bytes）' : '') }; }
      else { output = r.text; extra = { bytes: r.size }; }
      break;
    }
    case 'url':
    case 'url_component':
    case 'url_full':
    case 'uri': {
      const mode = scheme === 'url_full' || scheme === 'uri' ? 'uri' : 'component';
      const r = dec ? CORE.urlDecode(text, !!args.plus_as_space, mode) : CORE.urlEncode(text, mode);
      if (!r.ok) return dec ? fail('invalid', '含有无效的 % 转义序列', 'Contains an invalid % escape') : fail('invalid', '含有不成对的代理字符', 'Contains a lone surrogate');
      output = r.text;
      break;
    }
    case 'html':
      output = dec ? CORE.htmlUnescape(text) : CORE.htmlEscape(text);
      break;
    case 'unicode':
      output = dec ? CORE.unicodeUnescape(text) : CORE.unicodeEscape(text);
      break;
    case 'json':
    case 'json_string': {
      if (!dec) { output = CORE.jsonEscape(text); break; }
      const r = CORE.jsonUnescape(text);
      if (!r.ok) return fail('invalid', '不是有效的 JSON 字符串转义', 'Not a valid JSON string escape');
      output = r.text;
      break;
    }
    case 'hex': {
      if (!dec) { output = CORE.bytesToHex(CORE.utf8(text)); break; }
      const b = CORE.hexToBytes(text);
      if (!b) return fail('invalid', '不是有效的十六进制', 'Not valid hex');
      const t = CORE.decodeUtf8(b);
      if (t.ok) output = t.text;
      else { output = CORE.bytesToB64(b); extra = { binary: true, note: '不是 UTF-8 文本，按 Base64 给出 / not UTF-8, given as Base64' }; }
      break;
    }
    default:
      return fail('bad_scheme', '不支持的 scheme：' + scheme + '（可选 base64 / base64url / url / url_full / html / unicode / json_string / hex）',
        'Unsupported scheme ' + scheme + ' (base64, base64url, url, url_full, html, unicode, json_string, hex)');
  }
  const out = { scheme: scheme, direction: dec ? 'decode' : 'encode', output: output.length > MAX_OUT ? output.slice(0, MAX_OUT) : output };
  if (output.length > MAX_OUT) { out.output_truncated = true; out.output_length = output.length; }
  for (const k in extra) out[k] = extra[k];
  return out;
}

/* ---------------- cron_explain ---------------- */
const CRON_FIELD_ZH = { sec: '秒', min: '分', hour: '时', dom: '日', mon: '月', dow: '周', year: '年' };
const CRON_FIELD_EN = { sec: 'second', min: 'minute', hour: 'hour', dom: 'day-of-month', mon: 'month', dow: 'day-of-week', year: 'year' };
function cronErrText(e) {
  const f = e.field ? CRON_FIELD_ZH[e.field] + '字段' : '', fe = e.field ? CRON_FIELD_EN[e.field] + ' field' : '';
  switch (e.code) {
    case 'empty_expr': return ['表达式为空', 'empty expression'];
    case 'reboot': return ['@reboot 表示开机时运行一次，没有时间表', '@reboot runs once at startup; it has no schedule'];
    case 'macro': return ['不认识的宏 ' + e.token + '（可用 @yearly @monthly @weekly @daily @hourly）', 'unknown macro ' + e.token];
    case 'count': return ['字段数是 ' + e.token + '：应为 5 段（分 时 日 月 周）、6 段（秒 分 时 日 月 周）或 7 段（再加年）', 'got ' + e.token + ' fields: expected 5 (min hour dom mon dow), 6 (sec first) or 7 (plus year)'];
    case 'range': return [f + '的 ' + e.token + ' 超出范围' + (e.extra ? '（' + e.extra + '）' : ''), fe + ': ' + e.token + ' is out of range' + (e.extra ? ' (' + e.extra + ')' : '')];
    case 'order': return [f + '的范围 ' + e.token + ' 起点大于终点', fe + ': range ' + e.token + ' runs backwards'];
    case 'step': return [f + '的步长写法不对：' + e.token, fe + ': bad step in ' + e.token];
    case 'step0': return [f + '的步长不能为 0：' + e.token, fe + ': step cannot be 0 in ' + e.token];
    case 'question': return ['? 只能用在日或周字段', '? is only allowed in the day-of-month or day-of-week field'];
    case 'empty': return [f + '有空项（多余的逗号？）', fe + ': empty item (stray comma?)'];
    default: return [f + '无法识别：' + e.token, fe + ': cannot read ' + e.token];
  }
}
export async function cronExplain(args) {
  const expr = str(args && args.expression).trim();
  if (!expr) return fail('empty', '没有收到 cron 表达式（参数 expression）', 'No expression given');
  const z = zoneOf(args);
  if (z.error) return badZone(z);
  const p = CORE.cronParse(expr);
  if (!p.ok) {
    const t = cronErrText(p.error);
    return { valid: false, reason: t[0], reason_en: t[1] };
  }
  const d = CORE.cronDescribe(p);
  let from = Date.now();
  if (args.from) {
    const r = CORE.parseTsInput(str(args.from));
    if (!r.ok) return fail('bad_from', 'from 无法识别（用 ISO 时间或 Unix 时间戳）', 'from is not a date or timestamp');
    from = r.ms;
  }
  const count = Math.max(1, Math.min(50, Number(args.count) || 10));
  const n = CORE.cronNext(p, from, count, z.tz);
  const names = p.count === 5 ? ['min', 'hour', 'dom', 'mon', 'dow'] : p.count === 6 ? ['sec', 'min', 'hour', 'dom', 'mon', 'dow'] : ['sec', 'min', 'hour', 'dom', 'mon', 'dow', 'year'];
  const fields = {};
  for (const k of names) fields[CRON_FIELD_EN[k]] = p.fields[k].raw;
  const out = {
    valid: true,
    format: p.count === 5 ? '5 fields: minute hour day-of-month month day-of-week' : p.count === 6 ? '6 fields, seconds first: second minute hour day-of-month month day-of-week' : '7 fields (Quartz): second minute hour day-of-month month day-of-week year',
    fields: fields,
    description_zh: d.zh,
    description_en: d.en,
    timezone: z.name,
    next: n.times.map(function (t) { return when(t, z.tz); })
  };
  if (p.macro) out.expands_to = p.normalized;
  const warn = [];
  for (const w of p.warnings) {
    if (w === 'domOrDow') warn.push('日和周都限定了：标准 crontab 取「或」（满足任一即运行），Quartz 要求其一写 ? / both day-of-month and day-of-week are set: crontab runs when EITHER matches; Quartz needs one of them to be ?');
    else if (w === 'seconds') warn.push('6 段按「秒 分 时 日 月 周」理解（Spring / Quartz / node-cron）；系统 crontab 只认 5 段 / 6 fields read as seconds-first (Spring, Quartz, node-cron); system crontab takes 5');
    else if (w === 'neverDay') warn.push('这个日期在所选月份里不存在，永远不会运行 / that day never occurs in the chosen months: it never runs');
    else if (w === 'leapOnly') warn.push('2 月 29 日只在闰年出现 / Feb 29 only occurs in leap years');
  }
  if (n.skipped) warn.push('有 ' + n.skipped + ' 个时刻落在夏令时跳过的时段，已略过 / ' + n.skipped + ' time(s) fall in a DST gap and were skipped');
  if (!n.times.length) warn.push('在可计算的范围内找不到下一次运行 / no upcoming run found');
  if (warn.length) out.warnings = warn;
  return out;
}

/* ---------------- time_convert ---------------- */
export async function timeConvert(args) {
  const raw = str(args && args.value).trim();
  const z = zoneOf(args);
  if (z.error) return badZone(z);
  const now = Date.now();
  let r;
  if (!raw || raw.toLowerCase() === 'now') r = { ok: true, ms: now, unit: 'now' };
  else r = CORE.parseTsInput(raw, ['s', 'ms', 'us', 'ns'].indexOf(args.unit) >= 0 ? args.unit : 'auto');
  if (!r.ok) {
    return r.error === 'range'
      ? fail('range', '超出 JavaScript 日期范围（约 ±27.5 万年）', 'Outside the JavaScript date range (about ±275,000 years)')
      : fail('unrecognized', '无法识别：请给 Unix 时间戳（秒 / 毫秒 / 微秒 / 纳秒）或日期字符串', 'Unrecognized: give a Unix timestamp (s / ms / µs / ns) or a date string');
  }
  // A date string without a zone is read in the requested zone, not the host's.
  let ms = r.ms, how;
  if (r.unit === 'date' && (r.note === 'localTime' || r.note === 'utcDate')) {
    const m = /^(\d{4})-(\d{1,2})(?:-(\d{1,2}))?(?:[T ](\d{1,2}):(\d{2})(?::(\d{2}))?)?$/.exec(raw.replace(/\.\d+$/, ''));
    if (m) {
      const t = CORE.instantOf(+m[1], +m[2], +(m[3] || 1), +(m[4] || 0), +(m[5] || 0), +(m[6] || 0), z.tz);
      if (t !== null) ms = t + (/\.(\d+)$/.test(raw) ? Number('0.' + /\.(\d+)$/.exec(raw)[1]) * 1000 : 0);
    }
  }
  if (r.unit === 'now') how = 'now';
  else if (r.unit === 'date') how = r.note === 'utcDate' ? 'date only: read as 00:00 ' + z.name : r.note === 'localTime' ? 'no zone in the string: read as ' + z.name + ' time' : 'date string with its own zone';
  else how = { s: 'seconds', ms: 'milliseconds', us: 'microseconds', ns: 'nanoseconds' }[r.unit] + (r.auto ? ' (guessed from the number of digits)' : '');
  const frac = ms !== Math.floor(ms) || (r.unit !== 's' && r.unit !== 'date' && r.unit !== 'now');
  const out = {
    unix_s: Math.floor(ms / 1000),
    unix_ms: Math.floor(ms),
    iso_utc: CORE.isoUTC(ms),
    local: when(ms, z.tz, frac),
    timezone: z.name,
    relative: CORE.relTime(ms, now, false),
    parsed_as: how
  };
  return out;
}

/* ---------------- color_convert ---------------- */
export async function colorConvert(args) {
  const c = CORE.parseColor(str(args && args.color));
  if (!c.ok) return fail('bad_color', '无法识别颜色：' + str(args && args.color) + '（支持 #hex、rgb()、hsl()、hwb()、oklch()、oklab() 与 CSS 颜色名）', 'Cannot read the color (hex, rgb(), hsl(), hwb(), oklch(), oklab() and CSS names work)');
  const f = CORE.colorFormats(c);
  const out = { hex: f.hex, rgb: f.rgb, rgb_legacy: f.rgbLegacy, hsl: f.hsl, hsv: f.hsv, oklch: f.oklch, oklab: f.oklab };
  if (c.mapped) out.note = '超出 sRGB 色域：HEX / RGB / HSL 为降低色度后的近似值 / outside sRGB: HEX/RGB/HSL are the chroma-reduced fit';
  const bgRaw = str(args.background || args.against).trim();
  if (bgRaw) {
    const b = CORE.parseColor(bgRaw);
    if (!b.ok) { out.contrast = { error: '无法识别背景色 / cannot read the background color' }; return out; }
    const k = CORE.contrast(c, b);
    out.contrast = {
      background: CORE.colorFormats(b).hex,
      ratio: k.ratio,
      AA_normal_text: k.aa, AA_large_text: k.aaLarge, AAA_normal_text: k.aaa, AAA_large_text: k.aaaLarge, UI_components: k.ui
    };
    if (k.bgTranslucent) out.contrast.note = '背景半透明，按叠在白色上计算 / translucent background judged over white';
    if (!k.aa) {
      const fx = CORE.fixContrast(c, b, 4.5);
      if (fx && !fx.already) out.contrast.suggest_for_AA = CORE.colorFormats(fx).hex + '（' + (fx.lighter ? '调亮' : '调暗') + ' / ' + (fx.lighter ? 'lighter' : 'darker') + '，保持色相 / same hue）';
    }
  }
  return out;
}
