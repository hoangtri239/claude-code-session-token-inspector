'use strict';
// Claude Code Session Token Inspector, by viettel.trihm (Hoàng Minh Trí <hoangtri239@gmail.com>).
const vscode = require('vscode');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const core = require('./core');
const brand = require('./brand');

const NS = 'trihmInspector';
const sessions = new Map(); // file -> Session
const items = new Map(); // file -> StatusBarItem
const pinned = new Map(); // file -> pinned prompt index in the panel
let busy = false;
let panel = null;
let panelFile = null;
let lastPayload = '';
let extensionUri = null;

function cfg() {
  const c = vscode.workspace.getConfiguration(NS);
  return {
    scope: c.get('scope', 'workspace'),
    warn: c.get('warnTokens', 250000),
    danger: c.get('dangerTokens', 300000),
    showMinutes: c.get('showMinutes', 180),
    max: c.get('maxSessions', 4),
    projectsDir: c.get('projectsDir', '') || core.defaultProjectsDir(),
  };
}

async function projectDirs(c) {
  let names;
  try { names = await fs.promises.readdir(c.projectsDir); } catch { return []; }
  if (c.scope === 'all') return names.map((n) => path.join(c.projectsDir, n));
  const want = (vscode.workspace.workspaceFolders || []).map((f) => core.encodeProjectDir(f.uri.fsPath).toLowerCase());
  return names.filter((n) => want.includes(n.toLowerCase())).map((n) => path.join(c.projectsDir, n));
}

async function tick() {
  if (busy) return;
  busy = true;
  try {
    const c = cfg();
    const now = Date.now();
    const active = [];
    for (const d of await projectDirs(c)) {
      let files;
      try { files = await fs.promises.readdir(d); } catch { continue; }
      for (const f of files) {
        if (!f.endsWith('.jsonl')) continue;
        const fp = path.join(d, f);
        let st;
        try { st = await fs.promises.stat(fp); } catch { continue; }
        if (now - st.mtimeMs > c.showMinutes * 60e3) continue;
        let s = sessions.get(fp);
        if (!s) { s = new core.Session(fp); sessions.set(fp, s); }
        try { await s.update(); } catch { continue; }
        if (s.calls.size) active.push(s);
      }
    }
    const keep = new Set(active.map((s) => s.file));
    for (const k of [...sessions.keys()]) if (!keep.has(k) && k !== panelFile) sessions.delete(k);
    const shown = active.sort((a, b) => b.mtime - a.mtime).slice(0, c.max).sort((a, b) => a.startTs - b.startTs);
    renderAll(shown, c, now);
    postPanel(c);
  } finally { busy = false; }
}

function renderAll(shown, c, now) {
  const files = new Set(shown.map((s) => s.file));
  for (const [f, it] of items) if (!files.has(f)) { it.dispose(); items.delete(f); }
  shown.forEach((s, i) => {
    let it = items.get(s.file);
    if (!it) {
      it = vscode.window.createStatusBarItem(`${NS}.${s.id}`, vscode.StatusBarAlignment.Right, 200 - i);
      it.name = `${brand.short} · ${brand.handle}`;
      items.set(s.file, it);
    }
    const r = core.render(s.summary(now), c, now, core.shortName(s));
    it.text = r.text;
    const md = new vscode.MarkdownString(r.md);
    md.supportThemeIcons = true;
    it.tooltip = md;
    it.backgroundColor = r.level === 'ok' ? undefined : new vscode.ThemeColor(r.level === 'danger' ? 'statusBarItem.errorBackground' : 'statusBarItem.warningBackground');
    it.command = { command: `${NS}.openPanel`, title: 'Open Session Inspector', arguments: [s.file] };
    it.show();
  });
}

const liveSessions = () => [...sessions.values()].filter((s) => s.calls.size).sort((a, b) => b.mtime - a.mtime);

function postPanel(c = cfg()) {
  if (!panel) return;
  let s = panelFile && sessions.get(panelFile);
  if (!s) { s = liveSessions()[0]; panelFile = s ? s.file : null; }
  const list = liveSessions().map((x) => ({ file: x.file, label: core.sessionLabel(x) }));
  const payload = s ? core.buildPayload(s, list, c, pinned.get(s.file)) : { type: 'empty', brand };
  const str = JSON.stringify(payload);
  if (str === lastPayload) return;
  lastPayload = str;
  panel.webview.postMessage(payload);
}

function panelHtml() {
  const nonce = crypto.randomBytes(16).toString('base64');
  return fs.readFileSync(path.join(__dirname, 'panel.html'), 'utf8').replace(/\{\{NONCE\}\}/g, nonce);
}

function openPanel(file) {
  if (typeof file === 'string') panelFile = file;
  if (panel) panel.reveal(undefined, false);
  else {
    panel = vscode.window.createWebviewPanel(`${NS}.panel`, `Token Inspector · ${brand.handle}`, vscode.ViewColumn.Active, {
      enableScripts: true, retainContextWhenHidden: true, localResourceRoots: [],
    });
    panel.iconPath = vscode.Uri.joinPath(extensionUri, 'media', 'icon.png');
    panel.webview.html = panelHtml();
    panel.onDidDispose(() => { panel = null; lastPayload = ''; });
    panel.webview.onDidReceiveMessage((m) => {
      if (!m) return;
      if (m.type === 'contact') { contactAuthor(); return; }
      if (m.type === 'select') { if (m.i == null) pinned.delete(panelFile); else pinned.set(panelFile, m.i); }
      if (m.type === 'session' && sessions.has(m.file)) panelFile = m.file;
      lastPayload = '';
      postPanel();
    });
  }
  lastPayload = '';
  postPanel();
}

async function showPrompts(file) {
  const s = typeof file === 'string' ? sessions.get(file) : liveSessions()[0];
  if (!s) { vscode.window.showInformationMessage(`${brand.handle}: no active Claude Code session yet.`); return; }
  const picks = [];
  for (let i = s.prompts.length - 1; i >= 0; i--) {
    const r = s.promptRow(i);
    if (r.cost.n) {
      const c = r.cost;
      picks.push({
        label: `${core.money(c.total)} · ${core.calls(c.n)} · ${core.fmtTok(r.ctx)}`,
        description: `${core.hhmm(r.ts)} · ${Math.round(r.durMs / 60e3)}m · read ${core.money(c.cr)} · write ${core.money(c.cw)} · out ${core.money(c.out)}`,
        detail: r.text.slice(0, 160),
      });
    }
    if (r.afterCompact) picks.push({ label: 'compact', kind: vscode.QuickPickItemKind.Separator });
  }
  await vscode.window.showQuickPick(picks, {
    title: `${brand.handle} · Cost per prompt, session ${s.id.slice(0, 8)} (newest first)`,
    matchOnDescription: true, matchOnDetail: true,
  });
}

const contactAuthor = () => vscode.env.openExternal(vscode.Uri.parse(`mailto:${brand.email}?subject=${encodeURIComponent(brand.short)}`));

async function about(version) {
  const pick = await vscode.window.showInformationMessage(
    `${brand.product} ${version}`,
    { modal: true, detail: `Crafted by ${brand.author} (${brand.handle})\n${brand.email}\n\nFree. Runs locally: it only reads Claude Code logs on your machine.` },
    'Open Inspector', 'Email the author',
  );
  if (pick === 'Open Inspector') openPanel();
  if (pick === 'Email the author') contactAuthor();
}

async function welcomeOnce(context) {
  if (context.globalState.get('welcomed')) return;
  await context.globalState.update('welcomed', true);
  const pick = await vscode.window.showInformationMessage(
    `Welcome to ${brand.short} by ${brand.handle}! Your Claude Code sessions now show up in the status bar.`,
    'Open Inspector', 'About the author',
  );
  if (pick === 'Open Inspector') openPanel();
  if (pick === 'About the author') about(context.extension.packageJSON.version);
}

function activate(context) {
  extensionUri = context.extensionUri;

  const badge = vscode.window.createStatusBarItem(`${NS}.brand`, vscode.StatusBarAlignment.Right, 201);
  badge.name = `${brand.handle} · About`;
  badge.text = `$(sparkle) ${brand.handle}`;
  badge.tooltip = `${brand.product}\nCrafted by ${brand.author} · ${brand.email}`;
  badge.command = `${NS}.about`;
  badge.show();

  context.subscriptions.push(
    badge,
    vscode.commands.registerCommand(`${NS}.refresh`, () => { sessions.clear(); tick(); }),
    vscode.commands.registerCommand(`${NS}.openPanel`, openPanel),
    vscode.commands.registerCommand(`${NS}.showPrompts`, showPrompts),
    vscode.commands.registerCommand(`${NS}.about`, () => about(context.extension.packageJSON.version)),
    vscode.commands.registerCommand(`${NS}.contact`, contactAuthor),
    vscode.workspace.onDidChangeConfiguration((e) => { if (e.affectsConfiguration(NS)) tick(); }),
  );
  const timer = setInterval(tick, 5000);
  context.subscriptions.push({
    dispose() {
      clearInterval(timer);
      for (const it of items.values()) it.dispose();
      items.clear();
      if (panel) panel.dispose();
    },
  });
  tick();
  welcomeOnce(context);
}
function deactivate() {}
module.exports = { activate, deactivate };
