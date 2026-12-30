'use strict';
// Claude Code Session Token Inspector, by viettel.trihm (Hoàng Minh Trí).
// VS Code independent core: reads Claude Code .jsonl logs, groups API calls by prompt, estimates cost.
const fs = require('fs');
const path = require('path');
const os = require('os');
const brand = require('./brand');

const M = 1e6;
const PRICES_CHECKED = '2026-12-30';

// USD per 1M tokens. Source: https://platform.claude.com/docs/en/about-claude/pricing
const price = (name, inp, out, cw5, cw1h, cr, extra) => ({ name, inp, out, cw5, cw1h, cr, ...extra });
const PRICES = [
  [/(fable|mythos)-5-2/, price('Fable 5.2', 8, 40, 10, 16, 0.2)],
  [/(fable|mythos)-5-1/, price('Fable 5.1', 10, 50, 12.5, 20, 0.25)],
  [/(fable|mythos)-5(?!-\d(?!\d))/, price('Fable 5', 10, 50, 12.5, 20, 1)],
  [/opus-5-6/, price('Opus 5.6', 4, 20, 5, 8, 0.2)],
  [/opus-5-5/, price('Opus 5.5', 4, 20, 5, 8, 0.2)],
  [/opus-5(?!-\d(?!\d))/, price('Opus 5', 5, 25, 6.25, 10, 0.5)],
  [/opus-4-[5-8]/, price('Opus 4.x', 5, 25, 6.25, 10, 0.5)],
  [/opus-4-1(?!\d)|opus-4-20\d{6}/, price('Opus 4 / 4.1', 15, 75, 18.75, 30, 1.5)],
  [/sonnet-5-6/, price('Sonnet 5.6', 2, 10, 2.5, 4, 0.1)],
  [/sonnet-5-5/, price('Sonnet 5.5', 2, 10, 2.5, 4, 0.1)],
  [/sonnet-5(?!-\d(?!\d))/, price('Sonnet 5', 2, 10, 2.5, 4, 0.2)],
  [/sonnet-4/, price('Sonnet 4.x', 3, 15, 3.75, 6, 0.3)],
  // Haiku 5.5: a request whose prompt (cache reads and writes included) exceeds 100k tokens is billed at the long tier.
  [/haiku-5-5/, price('Haiku 5.5', 0.1, 0.5, 0.125, 0.2, 0.01, { long: price('Haiku 5.5', 0.5, 2.5, 0.625, 1, 0.05) })],
  [/haiku-4-5/, price('Haiku 4.5', 1, 5, 1.25, 2, 0.1)],
];
// Models released after this table was written are priced like the newest known sibling and flagged as estimated.
const FALLBACKS = [[/fable|mythos/, 'fable-5-2'], [/opus/, 'opus-5-6'], [/haiku/, 'haiku-5-5'], [/./, 'sonnet-5-6']];
const lookup = (m) => PRICES.find(([re]) => re.test(m));

function priceOf(model) {
  const m = String(model || '').toLowerCase();
  const hit = lookup(m);
  if (hit) return hit[1];
  const like = lookup(FALLBACKS.find(([re]) => re.test(m || 'sonnet'))[1])[1];
  return { ...like, estimated: true };
}

const ctxOf = (u) => (u.input_tokens || 0) + (u.cache_read_input_tokens || 0) + (u.cache_creation_input_tokens || 0);
const tierOf = (base, promptTokens) => (base.long && promptTokens > 100000 ? base.long : base);

function callCost(u, base) {
  const p = tierOf(base, ctxOf(u));
  const cw = u.cache_creation_input_tokens || 0;
  const cw1h = Math.min(cw, (u.cache_creation && u.cache_creation.ephemeral_1h_input_tokens) || 0);
  const k = {
    inp: ((u.input_tokens || 0) * p.inp) / M,
    cw: ((cw - cw1h) * p.cw5 + cw1h * p.cw1h) / M,
    cr: ((u.cache_read_input_tokens || 0) * p.cr) / M,
    out: ((u.output_tokens || 0) * p.out) / M,
  };
  k.total = k.inp + k.cw + k.cr + k.out;
  return k;
}
const zero = () => ({ inp: 0, cw: 0, cr: 0, out: 0, total: 0, n: 0 });
function addCost(acc, c) {
  const k = callCost(c.usage, priceOf(c.model));
  acc.inp += k.inp; acc.cw += k.cw; acc.cr += k.cr; acc.out += k.out; acc.total += k.total; acc.n++;
  return acc;
}
const contentLen = (cc) =>
  typeof cc === 'string' ? cc.length
    : Array.isArray(cc) ? cc.reduce((s, b) => s + (b && typeof b.text === 'string' ? b.text.length : 0), 0) : 0;
function toolHint(inp) {
  if (!inp || typeof inp !== 'object') return '';
  const v = inp.description || inp.file_path || inp.notebook_path || inp.path || inp.pattern || inp.url || inp.query || inp.skill || inp.command || inp.prompt || '';
  return String(v).replace(/\s+/g, ' ').trim().slice(0, 110);
}

function textOf(r) {
  const c = r.message && r.message.content;
  if (typeof c === 'string') return c;
  if (!Array.isArray(c)) return '';
  const t = c.filter((b) => b && b.type === 'text').map((b) => b.text || '');
  const plain = t.filter((x) => !x.trimStart().startsWith('<'));
  return (plain.length ? plain : t).join(' ');
}
function isUserPrompt(r) {
  if (r.type !== 'user' || r.isMeta || r.isSidechain || r.isCompactSummary) return false;
  const c = r.message && r.message.content;
  if (Array.isArray(c)) {
    if (c.some((b) => b && b.type === 'tool_result')) return false;
    if (!c.some((b) => b && b.type === 'text')) return false;
  } else if (typeof c !== 'string') return false;
  const t = textOf(r).trimStart();
  return !(t.startsWith('<command-') || t.startsWith('<local-command') || t.startsWith('[Request interrupted'));
}

class Session {
  constructor(file) {
    this.file = file;
    this.id = path.basename(file, '.jsonl');
    this.reset();
  }
  reset() {
    this.offset = 0; this.mtime = 0; this.startTs = 0;
    this.calls = new Map(); this.prompts = []; this.toolOwner = new Map();
    this.compacts = 0; this.compactCallIdx = 0; this.compactPromptIdx = 0; this.compactAt = new Set();
    this.title = null; this.aiTitle = null; this.lastMain = null; this.lastCallTs = 0; this.ttlMs = 5 * 60e3;
  }
  // Session name: /rename (custom-title) > ai-title > first 8 characters of the id. Never the prompt text.
  name() {
    return this.title || this.aiTitle || this.id.slice(0, 8);
  }
  async update() {
    const st = await fs.promises.stat(this.file);
    if (st.size < this.offset) this.reset();
    this.mtime = st.mtimeMs;
    if (st.size === this.offset) return false;
    const fh = await fs.promises.open(this.file, 'r');
    let buf;
    try {
      buf = Buffer.alloc(st.size - this.offset);
      await fh.read(buf, 0, buf.length, this.offset);
    } finally { await fh.close(); }
    const nl = buf.lastIndexOf(0x0a);
    if (nl < 0) return false; // line still being written
    this.offset += nl + 1;
    for (const line of buf.subarray(0, nl).toString('utf8').split('\n')) if (line.trim()) this.ingest(line);
    return true;
  }
  ingest(line) {
    let r;
    try { r = JSON.parse(line); } catch { return; }
    if (!r) return;
    const ts = Date.parse(r.timestamp) || 0;
    if (ts && !this.startTs) this.startTs = ts;
    if (r.type === 'custom-title' && r.customTitle) this.title = r.customTitle;
    if (r.type === 'ai-title' && r.aiTitle) this.aiTitle = r.aiTitle;
    if (r.type === 'system' && r.subtype === 'compact_boundary') {
      this.compacts++; this.compactCallIdx = this.calls.size; this.compactPromptIdx = this.prompts.length;
      this.compactAt.add(this.prompts.length);
      return;
    }
    const m = r.message;
    if (r.type === 'user' && m && Array.isArray(m.content) && m.content.some((b) => b && b.type === 'tool_result')) {
      for (const b of m.content) {
        if (!b || b.type !== 'tool_result') continue;
        const c = this.toolOwner.get(b.tool_use_id);
        if (c) c.resChars += contentLen(b.content);
      }
      return;
    }
    if (isUserPrompt(r)) {
      this.prompts.push({ ts, text: textOf(r).replace(/\s+/g, ' ').trim().slice(0, 300), keys: [] });
      return;
    }
    if (r.type !== 'assistant' || !m || !m.usage || m.model === '<synthetic>') return;
    const key = `${m.id}|${r.requestId}`;
    let c = this.calls.get(key);
    if (!c) {
      c = { ts, model: m.model, usage: m.usage, side: !!r.isSidechain, idx: this.calls.size, tools: [], kinds: new Set(), resChars: 0 };
      this.calls.set(key, c);
      if (this.prompts.length) this.prompts[this.prompts.length - 1].keys.push(key);
    } else c.usage = m.usage; // only the last record of a message carries the final numbers
    for (const b of Array.isArray(m.content) ? m.content : []) {
      if (!b) continue;
      c.kinds.add(b.type);
      if (b.type === 'tool_use' && !this.toolOwner.has(b.id)) {
        this.toolOwner.set(b.id, c);
        c.tools.push({ name: String(b.name || '').replace(/^mcp__/, ''), hint: toolHint(b.input) });
      }
    }
    if (!c.side) {
      this.lastMain = c;
      if (ts > this.lastCallTs) this.lastCallTs = ts;
      const cc = m.usage.cache_creation;
      if (cc && cc.ephemeral_1h_input_tokens > 0) this.ttlMs = 60 * 60e3;
    }
  }
  promptRow(i) {
    const pr = this.prompts[i];
    const cs = pr.keys.map((k) => this.calls.get(k)).filter(Boolean);
    const lastTs = cs.reduce((a, c) => Math.max(a, c.ts), pr.ts);
    const ctx = cs.filter((c) => !c.side).reduce((a, c) => Math.max(a, ctxOf(c.usage)), 0);
    return { i, ts: pr.ts, text: pr.text, cost: cs.reduce(addCost, zero()), durMs: lastTs - pr.ts, ctx, afterCompact: this.compactAt.has(i) };
  }
  promptCalls(i) {
    const pr = this.prompts[i];
    let prev = pr.ts;
    return pr.keys.map((k, n) => {
      const c = this.calls.get(k);
      const u = c.usage;
      const row = {
        n: n + 1, ts: c.ts, dt: c.ts - prev, model: c.model, side: c.side,
        inp: u.input_tokens || 0, cw: u.cache_creation_input_tokens || 0, cr: u.cache_read_input_tokens || 0, out: u.output_tokens || 0,
        ctx: ctxOf(u), cost: callCost(u, priceOf(c.model)), tools: c.tools, kinds: [...c.kinds], resChars: c.resChars,
      };
      prev = c.ts;
      return row;
    });
  }
  summary(now = Date.now()) {
    const all = [...this.calls.values()];
    let last = null;
    for (let i = this.prompts.length - 1; i >= 0; i--) if (this.prompts[i].keys.length) { last = this.promptRow(i); break; }
    const tail = this.prompts[this.prompts.length - 1];
    const main = this.lastMain;
    const base = priceOf(main && main.model);
    const ctx = main ? ctxOf(main.usage) : 0;
    const tier = tierOf(base, ctx);
    const expires = this.lastCallTs + this.ttlMs;
    return {
      id: this.id,
      title: this.name(),
      model: base.name, modelRaw: main && main.model,
      estimated: all.some((c) => priceOf(c.model).estimated),
      ctx, ttlMs: this.ttlMs, expires, warm: this.lastCallTs > 0 && now < expires,
      // Extra cost of re-writing the whole context once the cache has expired, instead of reading it.
      coldPenalty: (ctx * ((this.ttlMs >= 3600e3 ? tier.cw1h : tier.cw5) - tier.cr)) / M,
      last, pending: !!(tail && !tail.keys.length),
      running: now - this.mtime < 20000,
      total: all.reduce(addCost, zero()),
      sinceCompact: all.filter((c) => c.idx >= this.compactCallIdx).reduce(addCost, zero()),
      prompts: this.prompts.length, promptsSinceCompact: this.prompts.length - this.compactPromptIdx,
      compacts: this.compacts,
    };
  }
}

const sessionLabel = (s) => `${s.name().slice(0, 60)} · ${s.id.slice(0, 8)}`;
const shortName = (s, n = 22) => { const t = s.name(); return t.length > n ? t.slice(0, n - 1).trimEnd() + '…' : t; };

// Data sent to the webview panel.
function buildPayload(s, list, cfg, sel, now = Date.now()) {
  const summary = s.summary(now);
  const rows = [];
  let prevI = -1;
  for (let i = 0; i < s.prompts.length; i++) {
    if (!s.prompts[i].keys.length) continue;
    const r = s.promptRow(i);
    r.afterCompact = false;
    for (const k of s.compactAt) if (k > prevI && k <= i) r.afterCompact = true;
    prevI = i;
    rows.push(r);
  }
  const valid = sel != null && s.prompts[sel] && s.prompts[sel].keys.length > 0;
  const selected = valid ? sel : summary.last ? summary.last.i : null;
  return {
    type: 'data', file: s.file, sessions: list, cfg: { warn: cfg.warn, danger: cfg.danger },
    brand, pricesChecked: PRICES_CHECKED,
    summary, prompts: rows.slice(-60), selected, pinned: !!valid,
    selRow: selected == null ? null : s.promptRow(selected),
    calls: selected == null ? [] : s.promptCalls(selected),
  };
}

const fmtTok = (n) => (n >= 1000 ? `${Math.round(n / 1000)}k` : String(n));
const money = (x) => `$${x < 10 ? x.toFixed(2) : x.toFixed(1)}`;
const hhmm = (t) => new Date(t).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' });
const mdEsc = (s) => String(s).replace(/[\\`*_{}[\]()#+\-.!|<>~]/g, '\\$&');
const calls = (n) => `${n} call${n === 1 ? '' : 's'}`;
const promptsWord = (n) => `${n} prompt${n === 1 ? '' : 's'}`;

function render(s, cfg, now = Date.now(), label = '') {
  const level = s.ctx >= cfg.danger ? 'danger' : s.ctx >= cfg.warn ? 'warn' : 'ok';
  const icon = s.running ? '$(sync~spin)' : s.warm ? '$(flame)' : '$(history)';
  const minsLeft = Math.max(0, Math.ceil((s.expires - now) / 60e3));
  const parts = [fmtTok(s.ctx), s.warm ? `${minsLeft}m` : `cold +${money(s.coldPenalty)}`];
  if (s.last) parts.push(`${money(s.last.cost.total)} (${calls(s.last.cost.n)})`);
  const text = `${icon} ${label ? `${label} · ` : ''}${parts.join(' · ')}`;
  const ttlTxt = s.ttlMs >= 3600e3 ? '1h' : '5m';
  const rows = [
    ['Model', mdEsc(s.modelRaw || s.model)],
    ['Context', `**${s.ctx.toLocaleString('en-US')}** tokens · thresholds ${fmtTok(cfg.warn)} / ${fmtTok(cfg.danger)}`],
    [`Cache (${ttlTxt})`, s.warm ? `warm, **${minsLeft}m** left (cold at ${hhmm(s.expires)})` : `**cold** since ${hhmm(s.expires)}`],
    [s.warm ? 'If it goes cold' : 'Next prompt', `cache re-write ≈ **${money(s.coldPenalty)}**`],
  ];
  if (s.last) {
    const c = s.last.cost;
    rows.push([s.pending ? 'Previous prompt' : 'Last prompt', `${hhmm(s.last.ts)} · ${calls(c.n)} · ${Math.round(s.last.durMs / 60e3)}m → **${money(c.total)}**`]);
    rows.push(['↳ split', `cache read ${money(c.cr)} · cache write ${money(c.cw)} · output ${money(c.out)} · input ${money(c.inp)}`]);
  }
  if (s.compacts) rows.push(['Since last compact', `${promptsWord(s.promptsSinceCompact)} · ${calls(s.sinceCompact.n)} · ${money(s.sinceCompact.total)}`]);
  rows.push(['Whole session', `${promptsWord(s.prompts)} · ${calls(s.total.n)} · ${money(s.total.total)}${s.compacts ? ` · compacted ×${s.compacts}` : ''}`]);
  const md = [
    `**$(sparkle) ${mdEsc(brand.handle)}** · ${brand.short}`, '',
    `**Session \`${s.id.slice(0, 8)}\`**${s.running ? ' · running' : ''}  `,
    `_${mdEsc(s.title.slice(0, 90))}_`, '',
    '| | |', '|---|---|',
    ...rows.map(([a, b]) => `| ${a} | ${b} |`), '',
    s.estimated ? '_$(warning) Some models are newer than the price table: cost is estimated._\n' : '',
    '_Click to open the inspector. /compact calls and subagents are not included._', '',
    `_Crafted by ${mdEsc(brand.author)} · ${mdEsc(brand.handle)}_`,
  ].join('\n');
  return { text, md, level };
}

const encodeProjectDir = (p) => p.replace(/[^a-zA-Z0-9]/g, '-');
const defaultProjectsDir = () => path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'projects');

module.exports = {
  Session, render, buildPayload, sessionLabel, shortName, priceOf, callCost, fmtTok, money, hhmm, calls,
  encodeProjectDir, defaultProjectsDir, PRICES_CHECKED,
};
