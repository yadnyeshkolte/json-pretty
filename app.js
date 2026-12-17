'use strict';
/*
 * JSON Pretty: a JSON / JSON Lines formatter that runs entirely in the browser.
 *
 * It uses its own small parser instead of JSON.parse so that:
 *   - numbers keep their exact text (64-bit IDs in logs don't get rounded),
 *   - strings keep their original escapes,
 *   - syntax errors report a precise line and column with a helpful message.
 */
(() => {
  const $ = (s) => document.querySelector(s);
  const $$ = (s) => Array.from(document.querySelectorAll(s));

  // ------------------------------------------------------------------
  // Parser. Nodes:
  //   {t:'o', e:[[keyRaw, node], ...]}   object (keys kept raw, with quotes)
  //   {t:'a', a:[node, ...]}             array
  //   {t:'s'|'n'|'b'|'z', r:'raw text'}  string / number / boolean / null
  // ------------------------------------------------------------------
  class ParseError extends Error {
    constructor(msg, pos) { super(msg); this.pos = pos; }
  }
  const NUM_RE = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;
  const HEX4_RE = /[0-9a-fA-F]{4}/y;
  const MAX_DEPTH = 2000;

  const show = (c) => (c === undefined ? 'end of input' : JSON.stringify(c));

  // Parse one JSON value starting at `start`. Returns {node, end}.
  // When `whole` is true, only whitespace may follow the value.
  function parseValue(s, start = 0, whole = true) {
    let i = start;
    const n = s.length;
    const fail = (msg, at = i) => { throw new ParseError(msg, at); };

    const ws = () => {
      for (; i < n; i++) {
        const c = s.charCodeAt(i);
        if (c !== 32 && c !== 10 && c !== 13 && c !== 9) break;
      }
    };

    const str = () => {
      const st = i++;
      for (;;) {
        if (i >= n) fail('Unterminated string: the closing " is missing', st);
        const c = s.charCodeAt(i);
        if (c === 34) { i++; return s.slice(st, i); }
        if (c === 92) {
          const e = s[i + 1];
          if (e === 'u') {
            HEX4_RE.lastIndex = i + 2;
            if (!HEX4_RE.test(s)) fail('Invalid \\u escape: it needs 4 hex digits');
            i += 6;
          } else if (e !== undefined && '"\\/bfnrt'.includes(e)) {
            i += 2;
          } else {
            fail(`Invalid escape sequence \\${e === undefined ? '' : e}`);
          }
        } else if (c < 32) {
          fail(c === 10 ? 'Line break inside a string: use \\n instead' : 'Control character inside a string must be escaped');
        } else {
          i++;
        }
      }
    };

    const unexpected = () => {
      const c = s[i];
      if (c === "'") fail("Single quotes aren't valid JSON: use double quotes");
      if (c === '/' && (s[i + 1] === '/' || s[i + 1] === '*')) fail("Comments aren't allowed in JSON");
      if (/[A-Za-z_$]/.test(c)) {
        const word = /[A-Za-z_$][\w$]*/y; word.lastIndex = i;
        const w = word.exec(s)[0];
        if (w === 'undefined' || w === 'NaN' || w === 'Infinity') fail(`${w} isn't valid JSON: use null or a string`);
        if (w === 'True' || w === 'False' || w === 'None') fail(`${w} isn't valid JSON (Python style): use ${w === 'None' ? 'null' : w.toLowerCase()}`);
        fail(`Unexpected word "${w}": strings and keys need double quotes`);
      }
      fail(`Unexpected character ${show(c)}`);
    };

    const value = (d) => {
      ws();
      if (i >= n) fail('Unexpected end of input: a value is missing');
      const c = s.charCodeAt(i);

      if (c === 123 /* { */) {
        if (d > MAX_DEPTH) fail('Nesting is too deep');
        const open = i++;
        const e = [];
        ws();
        if (s[i] === '}') { i++; return { t: 'o', e }; }
        for (;;) {
          ws();
          if (s[i] !== '"') {
            if (i >= n) fail(`Unexpected end of input: the { opened at ${lc(s, open)} is never closed`);
            if (s[i] === '}' && e.length) fail("Trailing comma: remove the ',' before }");
            if (s[i] === "'") fail("Single quotes aren't valid JSON: use double quotes");
            if (/[A-Za-z_$]/.test(s[i])) fail('Object keys must be in double quotes');
            fail(`Expected a "quoted" key, found ${show(s[i])}`);
          }
          const k = str();
          ws();
          if (s[i] !== ':') fail(`Expected ':' after the key ${k}, found ${show(s[i])}`);
          i++;
          e.push([k, value(d + 1)]);
          ws();
          if (s[i] === ',') { i++; continue; }
          if (s[i] === '}') { i++; return { t: 'o', e }; }
          if (i >= n) fail(`Unexpected end of input: the { opened at ${lc(s, open)} is never closed`);
          if (s[i] === '"') fail("Missing ',' between object members");
          fail(`Expected ',' or '}' after a value, found ${show(s[i])}`);
        }
      }

      if (c === 91 /* [ */) {
        if (d > MAX_DEPTH) fail('Nesting is too deep');
        const open = i++;
        const a = [];
        ws();
        if (s[i] === ']') { i++; return { t: 'a', a }; }
        for (;;) {
          ws();
          if (s[i] === ']' && a.length) fail("Trailing comma: remove the ',' before ]");
          a.push(value(d + 1));
          ws();
          if (s[i] === ',') { i++; continue; }
          if (s[i] === ']') { i++; return { t: 'a', a }; }
          if (i >= n) fail(`Unexpected end of input: the [ opened at ${lc(s, open)} is never closed`);
          fail(`Expected ',' or ']' after an array item, found ${show(s[i])}`);
        }
      }

      if (c === 34 /* " */) return { t: 's', r: str() };

      if (c === 45 /* - */ || (c >= 48 && c <= 57)) {
        NUM_RE.lastIndex = i;
        const m = NUM_RE.exec(s);
        if (!m) fail('Invalid number');
        i += m[0].length;
        const nx = s[i];
        if (nx !== undefined && /[\d.eE]/.test(nx)) fail(s[i - 1] === '0' && /\d/.test(nx) ? 'Numbers cannot have leading zeros' : 'Invalid number');
        return { t: 'n', r: m[0] };
      }

      if (s.startsWith('true', i)) { i += 4; return { t: 'b', r: 'true' }; }
      if (s.startsWith('false', i)) { i += 5; return { t: 'b', r: 'false' }; }
      if (s.startsWith('null', i)) { i += 4; return { t: 'z', r: 'null' }; }
      return unexpected();
    };

    const node = value(0);
    const end = i;
    if (whole) {
      ws();
      if (i < n) fail('Unexpected data after the end of the JSON value', i);
    }
    return { node, end };
  }

  function lineCol(s, pos) {
    let line = 1, last = -1;
    for (let j = s.indexOf('\n'); j !== -1 && j < pos; j = s.indexOf('\n', j + 1)) { line++; last = j; }
    return { line, col: pos - last };
  }
  const lc = (s, pos) => { const p = lineCol(s, pos); return `line ${p.line}, column ${p.col}`; };

  // ------------------------------------------------------------------
  // JSON Lines / logs: one record per line. A line can be pure JSON or a log
  // line with JSON inside it ("2024-01-01 INFO {...}"); the text around the
  // JSON is kept as prefix/suffix.
  // ------------------------------------------------------------------
  function parseLines(text) {
    const lines = text.split(/\r?\n/);
    const recs = [];
    let json = 0, other = 0;
    for (let ln = 0; ln < lines.length; ln++) {
      const line = lines[ln];
      if (!line.trim()) continue;
      const rec = parseLine(line);
      rec.line = ln + 1;
      if (rec.node) json++; else other++;
      recs.push(rec);
    }
    return { recs, json, other };
  }

  function parseLine(line) {
    const t = line.trim();
    if (t[0] === '{' || t[0] === '[') {
      try { return { node: parseValue(t).node, prefix: '', suffix: '' }; } catch (e) { /* fall through */ }
    }
    // Look for a JSON object/array embedded in the line.
    const re = /[{[]/g;
    let m, tries = 0;
    while ((m = re.exec(line)) && tries++ < 25) {
      try {
        const { node, end } = parseValue(line, m.index, false);
        if (node.t === 'o' || (node.t === 'a' && node.a.length)) {
          return { node, prefix: line.slice(0, m.index).trim(), suffix: line.slice(end).trim() };
        }
      } catch (e) { /* try next bracket */ }
    }
    return { node: null, text: line };
  }

  // ------------------------------------------------------------------
  // Output. One writer interface produces either plain text or
  // highlighted HTML, so both always match exactly.
  // ------------------------------------------------------------------
  const esc = (t) => t.replace(/[&<>]/g, (c) => (c === '&' ? '&amp;' : c === '<' ? '&lt;' : '&gt;'));

  // Plain text. Also records which output lines hold non-JSON log text, so
  // the virtual view can dim them without re-parsing.
  function textWriter() {
    const out = [];
    const dim = new Set();
    let nl = 0;
    return {
      out, dim,
      p: (t) => {
        out.push(t);
        if (t.indexOf('\n') !== -1) for (let j = 0; j < t.length; j++) if (t.charCodeAt(j) === 10) nl++;
      },
      tok: (c, t) => { out.push(t); if (c === 'd') dim.add(nl); },
      done: () => out.join(''),
    };
  }
  function htmlWriter() {
    const out = [];
    return {
      out,
      p: (t) => out.push(t), // punctuation and whitespace only: no escaping needed
      tok: (c, t) => out.push('<span class="', c, '">', esc(t), '</span>'),
      done: () => out.join(''),
    };
  }

  const keyCache = new Map();
  function decodeKey(raw) {
    let v = keyCache.get(raw);
    if (v === undefined) {
      try { v = JSON.parse(raw); } catch (e) { v = raw; }
      if (keyCache.size > 50000) keyCache.clear();
      keyCache.set(raw, v);
    }
    return v;
  }
  const sortEntries = (e) => e.slice().sort((x, y) => {
    const a = decodeKey(x[0]), b = decodeKey(y[0]);
    return a < b ? -1 : a > b ? 1 : 0;
  });

  function writeNode(w, node, ind, sort, pad) {
    const t = node.t;
    if (t === 'o' || t === 'a') {
      const isO = t === 'o';
      let items = isO ? node.e : node.a;
      const op = isO ? '{' : '[', cl = isO ? '}' : ']';
      if (!items.length) { w.p(op + cl); return; }
      if (isO && sort) items = sortEntries(items);
      const p2 = pad + ind;
      const last = items.length - 1;
      w.p(ind ? op + '\n' : op);
      for (let j = 0; j <= last; j++) {
        if (ind) w.p(p2);
        if (isO) {
          w.tok('k', items[j][0]);
          w.p(ind ? ': ' : ':');
          writeNode(w, items[j][1], ind, sort, p2);
        } else {
          writeNode(w, items[j], ind, sort, p2);
        }
        if (j < last) w.p(ind ? ',\n' : ',');
        else if (ind) w.p('\n');
      }
      w.p(ind ? pad + cl : cl);
    } else {
      w.tok(t, node.r);
    }
  }

  function writeDoc(w, doc, opt) {
    if (doc.kind === 'json') { writeNode(w, doc.node, opt.ind, opt.sort, ''); return; }
    if (opt.linesOut === 'array') {
      writeNode(w, { t: 'a', a: doc.recs.filter((r) => r.node).map((r) => r.node) }, opt.ind, opt.sort, '');
      return;
    }
    const pretty = !!opt.ind;
    doc.recs.forEach((r, j) => {
      if (j) w.p(pretty ? '\n\n' : '\n');
      if (!r.node) { w.tok('d', r.text); return; }
      if (r.prefix) { w.tok('d', r.prefix); w.p(pretty ? '\n' : ' '); }
      writeNode(w, r.node, opt.ind, opt.sort, '');
      if (r.suffix) { w.p(' '); w.tok('d', r.suffix); }
    });
  }

  // Whether the current output is itself valid JSON / NDJSON (decides the download extension).
  function outputKind(doc, opt) {
    if (doc.kind === 'json' || opt.linesOut === 'array') return 'json';
    const clean = doc.recs.every((r) => r.node && !r.prefix && !r.suffix);
    if (clean && !opt.ind) return 'ndjson';
    return 'txt';
  }

  // ------------------------------------------------------------------
  // Stats
  // ------------------------------------------------------------------
  function stats(node) {
    let keys = 0, nodes = 0, depth = 0;
    const walk = (x, d) => {
      nodes++;
      if (d > depth) depth = d;
      if (x.t === 'o') { keys += x.e.length; for (const [, v] of x.e) walk(v, d + 1); }
      else if (x.t === 'a') { for (const v of x.a) walk(v, d + 1); }
    };
    walk(node, 0);
    return { keys, nodes, depth };
  }

  const fmtBytes = (b) => (b < 1024 ? `${b} B` : b < 1048576 ? `${(b / 1024).toFixed(1)} KB` : `${(b / 1048576).toFixed(1)} MB`);
  const fmtN = (x) => x.toLocaleString('en-US');
  const byteLen = (s) => (s.length < 2e6 ? new Blob([s]).size : s.length); // approximate for huge strings

  // ------------------------------------------------------------------
  // Tree view (children are built only when a node is expanded)
  // ------------------------------------------------------------------
  const CHUNK = 500;
  const IDENT = /^[A-Za-z_$][\w$]*$/;

  function el(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }

  function childPath(path, key, isIndex) {
    if (isIndex) return `${path}[${key}]`;
    const k = decodeKey(key);
    return typeof k === 'string' && IDENT.test(k) ? `${path}.${k}` : `${path}[${key}]`;
  }

  function summary(node) {
    if (node.t === 'o') return `{${node.e.length ? '…' : ''}} ${fmtN(node.e.length)} ${node.e.length === 1 ? 'key' : 'keys'}`;
    return `[${node.a.length ? '…' : ''}] ${fmtN(node.a.length)} ${node.a.length === 1 ? 'item' : 'items'}`;
  }

  function treeNode(label, node, path, depth, auto, sort) {
    const row = el('div', 'tn');
    const line = el('div', 'tl');
    row.append(line);
    const isC = (node.t === 'o' && node.e.length > 0) || (node.t === 'a' && node.a.length > 0);

    line.append(el('span', 'tg', isC ? '▸' : ''));
    if (label) {
      const lab = el('span', label.cls, label.text);
      if (label.copy) {
        lab.title = `Click to copy path: ${path}`;
        lab.addEventListener('click', (ev) => { ev.stopPropagation(); copyText(path, `Copied path ${path}`); });
      }
      line.append(lab);
      if (label.colon) line.append(el('span', 'p', ':'));
    }
    if (label && label.prefix) line.append(el('span', 'pre', label.prefix));

    if (!isC) {
      if (node.t === 'o' || node.t === 'a') line.append(el('span', 'sum', node.t === 'o' ? '{}' : '[]'));
      else line.append(el('span', node.t, node.r));
      return row;
    }

    line.classList.add('c');
    line.append(el('span', 'sum', summary(node)));
    let kids = null, open = false;

    const fill = () => {
      kids = el('div', 'tk');
      const items = node.t === 'o' ? (sort ? sortEntries(node.e) : node.e) : node.a;
      let shown = 0;
      const more = el('button', 'link more');
      more.type = 'button';
      const step = () => {
        const end = Math.min(items.length, shown + CHUNK);
        const frag = document.createDocumentFragment();
        for (let j = shown; j < end; j++) {
          if (node.t === 'o') {
            const [k, v] = items[j];
            frag.append(treeNode({ cls: 'key', text: k, copy: true, colon: true }, v, childPath(path, k, false), depth + 1, auto, sort));
          } else {
            frag.append(treeNode({ cls: 'idx', text: String(j), copy: true, colon: true }, items[j], childPath(path, j, true), depth + 1, auto, sort));
          }
        }
        shown = end;
        kids.insertBefore(frag, more.parentNode ? more : null);
        if (shown < items.length) {
          more.textContent = `Show ${fmtN(Math.min(CHUNK, items.length - shown))} more (${fmtN(items.length - shown)} left)`;
          if (!more.parentNode) kids.append(more);
        } else if (more.parentNode) {
          more.remove();
        }
      };
      more.addEventListener('click', step);
      step();
      row.append(kids);
    };

    const toggle = (want) => {
      open = want === undefined ? !open : want;
      if (open && !kids) fill();
      if (kids) kids.hidden = !open;
      row.classList.toggle('open', open);
    };
    line.addEventListener('click', () => toggle());
    if (depth < auto) toggle(true);
    return row;
  }

  function renderTree(doc, autoDepth, sort) {
    const wrap = el('div', 'tree');
    if (doc.kind === 'json') {
      wrap.append(treeNode(null, doc.node, '$', 0, autoDepth, sort));
    } else {
      for (const r of doc.recs.slice(0, 5000)) {
        if (!r.node) {
          const row = el('div', 'tn');
          const line = el('div', 'tl');
          line.append(el('span', 'tg', ''), el('span', 'idx', `line ${r.line}`), el('span', 'pre', r.text));
          row.append(line);
          wrap.append(row);
        } else {
          wrap.append(treeNode({ cls: 'idx', text: `line ${r.line}`, prefix: r.prefix }, r.node, '$', 0, autoDepth, sort));
        }
      }
      if (doc.recs.length > 5000) wrap.append(el('p', 'sum', `Tree view shows the first 5,000 lines. Switch to Text view to see all ${fmtN(doc.recs.length)}.`));
    }
    return wrap;
  }

  // ------------------------------------------------------------------
  // App state and UI
  // ------------------------------------------------------------------
  const ui = {
    input: $('#input'), out: $('#out'), status: $('#status'), inInfo: $('#inInfo'),
    mode: $('#mode'), indent: $('#indent'), sortKeys: $('#sortKeys'), linesOut: $('#linesOut'),
    fileInput: $('#fileInput'), bigNote: $('#bigNote'), drop: $('#drop'), toast: $('#toast'),
    treeTools: $('.tree-tools'), dlBtn: $('#dlBtn'), copyBtn: $('#copyBtn'),
  };
  const BIG_INPUT = 4 * 1024 * 1024;   // larger inputs aren't put in the textarea
  const BIG_HTML = 1.5 * 1024 * 1024;  // larger outputs use the virtual (windowed) text view
  const AUTO_LIVE = 1024 * 1024;       // auto-format as you type up to this size

  const state = {
    big: null,           // {text, name} when a large file was loaded
    fileName: null,
    doc: null,           // parsed document
    output: '',          // current formatted text
    outKind: 'json',
    view: 'text',
    treeDepth: 2,
  };

  const prefs = (() => {
    try { return JSON.parse(localStorage.getItem('jp-prefs')) || {}; } catch (e) { return {}; }
  })();
  const savePrefs = () => {
    try {
      localStorage.setItem('jp-prefs', JSON.stringify({
        indent: ui.indent.value, sort: ui.sortKeys.checked, view: state.view,
        mode: ui.mode.value, linesOut: ui.linesOut.value,
      }));
    } catch (e) { /* ignore */ }
  };
  if (prefs.indent) ui.indent.value = prefs.indent;
  if (prefs.mode) ui.mode.value = prefs.mode;
  if (prefs.linesOut) ui.linesOut.value = prefs.linesOut;
  ui.sortKeys.checked = !!prefs.sort;
  if (prefs.view === 'tree') state.view = 'tree';

  const getText = () => (state.big ? state.big.text : ui.input.value);
  const options = () => {
    const v = ui.indent.value;
    return { ind: v === 'tab' ? '\t' : v === '0' ? '' : ' '.repeat(+v), sort: ui.sortKeys.checked, linesOut: ui.linesOut.value };
  };

  let toastTimer;
  function toast(msg) {
    ui.toast.textContent = msg;
    ui.toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => ui.toast.classList.remove('show'), 2200);
  }

  function setStatus(parts) {
    ui.status.replaceChildren(...parts.map((p) => {
      if (typeof p === 'string') return el('span', '', p);
      return el('span', `pill ${p.cls}`, p.text);
    }));
  }

  function updateInputInfo() {
    const t = getText();
    if (!t) { ui.inInfo.textContent = '\u00a0'; return; }
    const lines = t.length < 5e6 ? t.split('\n').length : null;
    ui.inInfo.textContent = [state.fileName, fmtBytes(byteLen(t)), lines !== null ? `${fmtN(lines)} ${lines === 1 ? 'line' : 'lines'}` : null].filter(Boolean).join(' · ');
  }

  function showEmpty() {
    stopVirtual();
    state.doc = null; state.output = '';
    ui.status.replaceChildren();
    ui.out.replaceChildren(emptyTpl.cloneNode(true));
    bindSamples();
    ui.linesOut.hidden = true;
    syncButtons();
  }

  function syncButtons() {
    const has = !!state.output;
    ui.dlBtn.disabled = !has;
    ui.copyBtn.disabled = !has;
    ui.treeTools.hidden = state.view !== 'tree' || !state.doc;
  }

  // Parse the input and render the result.
  function run() {
    const raw = getText();
    const text = raw.charCodeAt(0) === 0xfeff ? raw.slice(1) : raw;
    updateInputInfo();
    if (!text.trim()) { showEmpty(); return; }

    const mode = ui.mode.value;
    const t0 = performance.now();
    let doc = null, err = null;

    if (mode !== 'lines') {
      try {
        doc = { kind: 'json', node: parseValue(text).node };
      } catch (e) {
        if (!(e instanceof ParseError)) { err = { msg: e.message, pos: 0 }; }
        else err = { msg: e.message, pos: e.pos };
      }
    }
    if (!doc && mode !== 'json') {
      const trimmed = text.trim();
      const multi = trimmed.includes('\n');
      // A document whose first line is a lone "{" or "[" is a broken
      // pretty-printed JSON file, not a log: show its syntax error instead.
      const firstLine = trimmed.slice(0, trimmed.indexOf('\n') + 1 || undefined).trim();
      const prettyDoc = multi && (firstLine === '{' || firstLine === '[');
      const pl = prettyDoc && mode === 'auto' ? { recs: [], json: 0, other: 0 } : parseLines(text);
      const ratio = pl.json / Math.max(1, pl.json + pl.other);
      const looksLikeLines = mode === 'lines' ||
        (multi && pl.json > 0 && ratio >= 0.3 && (pl.json >= 2 || ratio >= 0.5)) ||
        (!multi && pl.json === 1 && (!/^[[{]/.test(trimmed) || /after the end/.test(err ? err.msg : '')));
      if (looksLikeLines) {
        doc = { kind: 'lines', recs: pl.recs, json: pl.json, other: pl.other };
        err = null;
      }
    }

    if (!doc) {
      showError(text, err || { msg: 'No JSON found in the input', pos: 0 });
      return;
    }

    state.doc = doc;
    ui.linesOut.hidden = doc.kind !== 'lines';
    render(performance.now() - t0);
  }

  function render(parseMs) {
    const doc = state.doc;
    if (!doc) return;
    const opt = options();
    const t0 = performance.now();
    const tw = textWriter();
    writeDoc(tw, doc, opt);
    state.output = tw.done();
    state.outKind = outputKind(doc, opt);
    stopVirtual();

    if (state.view === 'tree') {
      ui.out.replaceChildren(renderTree(doc, state.treeDepth, opt.sort));
    } else if (state.output.length > BIG_HTML) {
      renderVirtual(state.output, tw.dim);
    } else {
      const code = el('div', 'code');
      const lines = countLines(state.output);
      if (lines <= 300000) {
        const g = el('pre', 'gutter');
        g.setAttribute('aria-hidden', 'true');
        g.textContent = Array.from({ length: lines }, (_, j) => j + 1).join('\n');
        code.append(g);
      }
      const src = el('pre', 'src');
      const hw = htmlWriter();
      writeDoc(hw, doc, opt);
      src.innerHTML = hw.done();
      code.append(src);
      ui.out.replaceChildren(code);
      ui.out.scrollTop = 0;
    }

    // Status line
    const parts = [];
    const ms = Math.round((parseMs || 0) + performance.now() - t0);
    if (doc.kind === 'json') {
      const st = stats(doc.node);
      const type = { o: 'object', a: 'array', s: 'string', n: 'number', b: 'boolean', z: 'null' }[doc.node.t];
      parts.push({ cls: 'ok', text: 'Valid JSON' }, type);
      if (doc.node.t === 'a') parts.push(`${fmtN(doc.node.a.length)} items`);
      if (st.keys) parts.push(`${fmtN(st.keys)} keys`);
      parts.push(`depth ${st.depth}`);
    } else {
      parts.push({ cls: doc.other ? 'warn' : 'ok', text: 'JSON Lines' }, `${fmtN(doc.json)} JSON ${doc.json === 1 ? 'record' : 'records'}`);
      if (doc.other) parts.push(`${fmtN(doc.other)} non-JSON ${doc.other === 1 ? 'line' : 'lines'} kept as is`);
    }
    parts.push(`${fmtBytes(byteLen(getText()))} → ${fmtBytes(byteLen(state.output))}`);
    if (state.view === 'text' && state.output.length > BIG_HTML) parts.push('large output: fast scrolling view (Ctrl+F only finds what is on screen)');
    parts.push(`${ms} ms`);
    setStatus(parts);
    syncButtons();
  }

  // ---------------- virtual text view for large outputs ----------------
  // Only the lines on screen are in the DOM. Colours come from a per-line
  // tokenizer, which is exact for pretty-printed output.
  const LINE_TOK = /("(?:[^"\\]|\\.)*")(\s*:)?|(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)|\b(true|false)\b|\b(null)\b/g;
  function hlLine(l) {
    let html = '', last = 0, m;
    LINE_TOK.lastIndex = 0;
    while ((m = LINE_TOK.exec(l))) {
      html += esc(l.slice(last, m.index));
      if (m[1]) html += `<span class="${m[2] ? 'k' : 's'}">${esc(m[1])}</span>${m[2] || ''}`;
      else if (m[3]) html += `<span class="n">${m[3]}</span>`;
      else if (m[4]) html += `<span class="b">${m[4]}</span>`;
      else html += `<span class="z">${m[5]}</span>`;
      last = LINE_TOK.lastIndex;
    }
    return html + esc(l.slice(last));
  }

  let virt = null;
  function stopVirtual() {
    if (virt) { ui.out.removeEventListener('scroll', virt.onScroll); virt = null; }
  }

  function renderVirtual(text, dim) {
    const lines = text.split('\n');
    let maxLen = 0;
    for (const l of lines) if (l.length > maxLen) maxLen = l.length;
    const MAX_COLS = 2000; // very long lines are cut in this view (Copy/Download keep them whole)
    const digits = String(lines.length).length;

    const spacer = el('div', 'vspace');
    const win = el('div', 'code vwin');
    const gut = el('pre', 'gutter');
    gut.setAttribute('aria-hidden', 'true');
    gut.style.minWidth = `calc(${digits}ch + 14px)`;
    const src = el('pre', 'src');
    win.append(gut, src);
    spacer.append(win);
    ui.out.replaceChildren(spacer);

    const LH = parseFloat(getComputedStyle(src).lineHeight) || 19.5;
    const PAD = 12;
    const total = lines.length * LH;
    const H = Math.min(total, 1.2e7); // browsers cap element height, so scale very long outputs
    spacer.style.height = `${H + PAD * 2}px`;
    spacer.style.width = `calc(${Math.min(maxLen, MAX_COLS) + digits}ch + 80px)`;

    let pending = false;
    const draw = () => {
      pending = false;
      const st = ui.out.scrollTop, vh = ui.out.clientHeight || 600;
      const real = H === total ? st : (st / Math.max(1, H - vh)) * Math.max(0, total - vh);
      const first = Math.max(0, Math.floor(real / LH) - 10);
      const last = Math.min(lines.length, first + Math.ceil(vh / LH) + 20);
      let g = '', h = '';
      for (let j = first; j < last; j++) {
        const l = lines[j].length > MAX_COLS ? lines[j].slice(0, MAX_COLS) + ' …' : lines[j];
        g += (j + 1) + '\n';
        h += (dim.has(j) ? `<span class="d">${esc(l)}</span>` : hlLine(l)) + '\n';
      }
      gut.textContent = g;
      src.innerHTML = h;
      win.style.transform = `translateY(${st + first * LH - real}px)`; // the pre's own padding adds PAD
    };
    const onScroll = () => { if (!pending) { pending = true; requestAnimationFrame(draw); } };
    ui.out.addEventListener('scroll', onScroll);
    virt = { onScroll };
    ui.out.scrollTop = 0;
    draw();
  }

  function countLines(s) {
    let c = 1;
    for (let j = s.indexOf('\n'); j !== -1; j = s.indexOf('\n', j + 1)) c++;
    return c;
  }

  function showError(text, err) {
    stopVirtual();
    state.doc = null; state.output = '';
    ui.linesOut.hidden = true;
    const { line, col } = lineCol(text, err.pos);
    setStatus([{ cls: 'bad', text: 'Invalid JSON' }, `line ${line}, column ${col}`]);

    const box = el('div', 'err');
    box.append(el('h3', '', err.msg));
    box.append(el('p', '', `At line ${line}, column ${col}.`));

    // Snippet: two lines of context, then the error line with a caret
    const ls = text.split('\n');
    const from = Math.max(0, line - 3), to = Math.min(ls.length, line + 1);
    const w = String(to).length;
    const pre = el('pre');
    for (let j = from; j < to; j++) {
      let l = ls[j].replace(/\r$/, '');
      let c = col;
      if (l.length > 160) { // keep very long (minified) lines readable around the error
        const st = j === line - 1 ? Math.max(0, col - 80) : 0;
        l = (st ? '…' : '') + l.slice(st, st + 160) + (l.length > st + 160 ? '…' : '');
        if (j === line - 1) c = col - st + (st ? 1 : 0);
      }
      pre.append(`${String(j + 1).padStart(w)} │ ${l}\n`);
      if (j === line - 1) pre.append(el('span', 'hl', `${' '.repeat(w)} │ ${' '.repeat(Math.max(0, c - 1))}^\n`));
    }
    box.append(pre);

    if (!state.big) {
      const jump = el('button', '', 'Show in input');
      jump.type = 'button';
      jump.addEventListener('click', () => {
        ui.input.focus();
        ui.input.setSelectionRange(err.pos, Math.min(err.pos + 1, ui.input.value.length));
        const lh = parseFloat(getComputedStyle(ui.input).lineHeight) || 19;
        ui.input.scrollTop = Math.max(0, (line - 5) * lh);
      });
      box.append(jump);
    }
    if (ui.mode.value === 'json') {
      box.append(el('p', 'hint', 'If this is a log file with one JSON object per line, set the mode to "JSON Lines / logs".'));
    }
    ui.out.replaceChildren(box);
    syncButtons();
  }

  // ---------------- input handling ----------------
  let timer;
  ui.input.addEventListener('input', () => {
    state.fileName = null;
    clearTimeout(timer);
    if (ui.input.value.length > AUTO_LIVE) { updateInputInfo(); timer = setTimeout(run, 700); return; }
    timer = setTimeout(run, 200);
  });
  ui.input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); clearTimeout(timer); run(); }
    if (e.key === 'Tab' && !e.shiftKey && !e.ctrlKey && !e.altKey) {
      e.preventDefault();
      document.execCommand('insertText', false, '  ');
    }
  });

  function setInput(text, name) {
    state.fileName = name || null;
    if (text.length > BIG_INPUT) {
      state.big = { text, name };
      ui.input.value = '';
      ui.input.disabled = true;
      ui.bigNote.replaceChildren(
        el('b', '', `${name || 'Pasted text'} (${fmtBytes(byteLen(text))})`),
        el('span', '', 'This is too large to edit here, so it is formatted directly. Use Clear to start over.'),
      );
      ui.bigNote.hidden = false;
    } else {
      state.big = null;
      ui.input.disabled = false;
      ui.bigNote.hidden = true;
      ui.input.value = text;
    }
    clearTimeout(timer);
    run();
  }

  async function readFile(file) {
    try {
      let bytes = new Uint8Array(await file.arrayBuffer());
      if (bytes[0] === 0x1f && bytes[1] === 0x8b) {
        if (!('DecompressionStream' in window)) { toast('This browser cannot open .gz files'); return; }
        const ds = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
        bytes = new Uint8Array(await new Response(ds).arrayBuffer());
      }
      const text = new TextDecoder('utf-8').decode(bytes);
      if (text.indexOf('\u0000') !== -1 && text.indexOf('\u0000') < 1000) { toast(`${file.name} looks like a binary file`); return; }
      setInput(text, file.name);
      toast(`Loaded ${file.name}`);
    } catch (e) {
      toast(`Could not read ${file.name}: ${e.message}`);
    }
  }

  ui.fileInput.addEventListener('change', () => {
    const f = ui.fileInput.files[0];
    if (f) readFile(f);
    ui.fileInput.value = '';
  });

  $('#pasteBtn').addEventListener('click', async () => {
    try {
      const t = await navigator.clipboard.readText();
      if (!t) { toast('The clipboard is empty'); return; }
      setInput(t, null);
    } catch (e) {
      ui.input.focus();
      toast('Clipboard access was blocked: press Ctrl+V (Cmd+V) in the input box instead');
    }
  });

  $('#clearBtn').addEventListener('click', () => {
    state.big = null; state.fileName = null;
    ui.input.disabled = false; ui.bigNote.hidden = true;
    ui.input.value = '';
    showEmpty(); updateInputInfo();
    ui.input.focus();
  });

  // Large pastes go straight to the formatter instead of into the textarea.
  ui.input.addEventListener('paste', (e) => {
    const t = e.clipboardData && e.clipboardData.getData('text');
    if (t && t.length > BIG_INPUT) { e.preventDefault(); setInput(t, null); }
  });

  // Drag and drop anywhere on the page
  let dragDepth = 0;
  const hasFiles = (e) => e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files');
  window.addEventListener('dragenter', (e) => { if (!hasFiles(e)) return; e.preventDefault(); dragDepth++; ui.drop.hidden = false; });
  window.addEventListener('dragover', (e) => { if (hasFiles(e)) e.preventDefault(); });
  window.addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; ui.drop.hidden = true; } });
  window.addEventListener('drop', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragDepth = 0; ui.drop.hidden = true;
    const f = e.dataTransfer.files[0];
    if (f) readFile(f);
  });

  // ---------------- output controls ----------------
  for (const sel of [ui.indent, ui.sortKeys, ui.linesOut]) {
    sel.addEventListener('change', () => { savePrefs(); if (state.doc) render(0); });
  }
  ui.mode.addEventListener('change', () => { savePrefs(); run(); });

  $$('.seg button').forEach((b) => b.addEventListener('click', () => {
    state.view = b.dataset.view;
    $$('.seg button').forEach((x) => x.classList.toggle('on', x === b));
    savePrefs();
    if (state.doc) render(0); else syncButtons();
  }));
  $$('.seg button').forEach((x) => x.classList.toggle('on', x.dataset.view === state.view));

  $('#expandBtn').addEventListener('click', () => {
    if (!state.doc) return;
    const big = state.doc.kind === 'json' ? stats(state.doc.node).nodes > 20000 : state.doc.recs.length > 300;
    state.treeDepth = big ? 5 : Infinity;
    if (big) toast('Large document: expanded 5 levels deep');
    render(0);
  });
  $('#collapseBtn').addEventListener('click', () => {
    state.treeDepth = state.doc && state.doc.kind === 'lines' ? 0 : 1;
    render(0);
    state.treeDepth = 2;
  });

  async function copyText(text, msg) {
    try {
      await navigator.clipboard.writeText(text);
    } catch (e) {
      const ta = el('textarea');
      ta.value = text; document.body.append(ta); ta.select();
      document.execCommand('copy'); ta.remove();
    }
    toast(msg || 'Copied');
  }
  ui.copyBtn.addEventListener('click', () => { if (state.output) copyText(state.output, `Copied ${fmtBytes(byteLen(state.output))}`); });

  ui.dlBtn.addEventListener('click', () => {
    if (!state.output) return;
    const ext = state.outKind;
    let base = (state.fileName || 'formatted').replace(/\.gz$/i, '').replace(/\.(json|jsonl|ndjson|log|txt)$/i, '');
    const name = `${base}${options().ind ? '.pretty' : '.min'}.${ext}`;
    const type = ext === 'json' ? 'application/json' : ext === 'ndjson' ? 'application/x-ndjson' : 'text/plain';
    const url = URL.createObjectURL(new Blob([state.output], { type: `${type};charset=utf-8` }));
    const a = el('a');
    a.href = url; a.download = name;
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    toast(`Downloading ${name}`);
  });

  // ---------------- theme ----------------
  $('#themeBtn').addEventListener('click', () => {
    const root = document.documentElement;
    const cur = root.dataset.theme || (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark');
    const next = cur === 'light' ? 'dark' : 'light';
    root.dataset.theme = next;
    try { localStorage.setItem('jp-theme', next); } catch (e) { /* ignore */ }
  });

  // ---------------- samples ----------------
  const SAMPLES = {
    json: '{"service":"checkout","version":"2.4.1","healthy":true,"requestId":"9f1c2a7e-4b1d-4c55-a0f2-77d3e1b2c9aa","traceId":1234567890123456789,"latencyMs":{"p50":12.5,"p95":48.25,"p99":120},"regions":["ap-south-1","eu-west-1","us-east-1"],"owner":null,"limits":{"rps":2500,"burst":5000,"features":{"retries":3,"circuitBreaker":{"enabled":true,"threshold":0.25}}},"tags":[],"message":"Order placed for user \\"asha\\" \\u2014 total ₹1,299"}',
    logs: [
      '{"ts":"2026-12-17T09:14:02.118Z","level":"info","msg":"server started","port":8080,"pid":4121}',
      '{"ts":"2026-12-17T09:14:05.402Z","level":"info","msg":"GET /api/orders","status":200,"durationMs":14,"user":{"id":90071992547409931,"role":"admin"}}',
      '2026-12-17 09:14:07,233 WARN  [worker-3] retrying job {"jobId":"j-7781","attempt":2,"error":{"code":"ETIMEDOUT","host":"db-replica-2"}}',
      'plain text line without any JSON',
      '{"ts":"2026-12-17T09:14:09.001Z","level":"error","msg":"payment failed","order":{"id":"o-5521","items":[{"sku":"A1","qty":2},{"sku":"B7","qty":1}]},"retryable":false}',
    ].join('\n'),
    broken: '{\n  "name": "demo",\n  "items": [1, 2, 3],\n  "nested": {\n    "ok": true\n    "missing": "comma above"\n  }\n}',
  };

  const emptyTpl = ui.out.querySelector('.empty').cloneNode(true);
  function bindSamples() {
    ui.out.querySelectorAll('[data-sample]').forEach((b) => b.addEventListener('click', () => {
      ui.mode.value = 'auto';
      setInput(SAMPLES[b.dataset.sample], null);
    }));
  }

  bindSamples();
  syncButtons();
  updateInputInfo();
  if (ui.input.value) run(); // e.g. text restored by the browser after a reload
})();
