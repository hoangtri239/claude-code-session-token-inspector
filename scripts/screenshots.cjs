'use strict';
// Builds media/icon.png and docs/images/*.png from synthetic data.
// PLAYWRIGHT_CORE=<path to playwright-core> CODE_EXE=<path to Code.exe> node scripts/screenshots.cjs
const fs = require('fs');
const os = require('os');
const path = require('path');
const { _electron, chromium } = require(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const core = require('../core');
const { writeDemo } = require('./demo-data.cjs');

const root = path.join(__dirname, '..');
const img = path.join(root, 'docs', 'images');
const codeExe = process.env.CODE_EXE || path.join(process.env.LOCALAPPDATA || '', 'Programs', 'Microsoft VS Code', 'Code.exe');
const CFG = { warn: 250000, danger: 300000 };

const ICON = `<body style="margin:0;background:transparent"><svg width="256" height="256" viewBox="0 0 256 256" xmlns="http://www.w3.org/2000/svg">
<defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#00e5ff"/><stop offset="1" stop-color="#ff2bd6"/></linearGradient></defs>
<rect x="4" y="4" width="248" height="248" rx="52" fill="#070a18" stroke="url(#g)" stroke-width="6"/>
<circle cx="112" cy="96" r="60" fill="none" stroke="url(#g)" stroke-width="13"/>
<path d="M156 140 L200 176" stroke="url(#g)" stroke-width="17" stroke-linecap="round"/>
<rect x="80" y="100" width="17" height="28" rx="4" fill="#00e5ff"/><rect x="104" y="80" width="17" height="48" rx="4" fill="#8b7bff"/><rect x="128" y="62" width="17" height="66" rx="4" fill="#ff2bd6"/>
<text x="128" y="222" text-anchor="middle" font-family="Cascadia Code, Consolas, monospace" font-weight="800" font-size="48" letter-spacing="2" fill="#fff">trihm</text></svg></body>`;

async function prepare(tmp) {
  const workspace = path.join(tmp, 'shop-web');
  fs.mkdirSync(path.join(workspace, 'src', 'checkout'), { recursive: true });
  fs.writeFileSync(path.join(workspace, 'src', 'checkout', 'price.ts'), 'export const total = (items: number[]) => items.reduce((a, b) => a + b, 0);\n');
  fs.writeFileSync(path.join(workspace, 'README.md'), '# shop-web (demo)\n');
  const projects = path.join(tmp, 'projects');
  const dir = writeDemo(projects, workspace);
  const old = new Date(Date.now() - 120e3); // idle, not "running"
  for (const f of fs.readdirSync(dir)) fs.utimesSync(path.join(dir, f), old, old);
  return { workspace, projects, dir };
}

async function panelShots(browser, dir) {
  const s = new core.Session(path.join(dir, '7f3a91c2-1111-4a10-9c00-000000000001.jsonl'));
  await s.update();
  let sel = 0;
  s.prompts.forEach((p, i) => { if (p.keys.length > s.prompts[sel].keys.length) sel = i; });
  const data = core.buildPayload(s, [{ file: s.file, label: core.sessionLabel(s) }], CFG, sel);
  const html = fs.readFileSync(path.join(root, 'panel.html'), 'utf8')
    .replace(/<meta http-equiv="Content-Security-Policy"[^>]*>/, '').replace(/\{\{NONCE\}\}/g, 'x')
    .replace('<script nonce="x">', '<script>window.acquireVsCodeApi=()=>({postMessage(){}});</script><script nonce="x">');
  const page = await browser.newPage({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1.5, reducedMotion: 'reduce' });
  page.on('pageerror', (e) => console.log('PANEL ERROR', e.message));
  await page.setContent(html);
  await page.evaluate((d) => window.postMessage(d, '*'), data);
  await page.waitForSelector('#detail table');
  await page.addStyleTag({ content: '.floor{display:none}body::before{position:absolute}.watermark{position:absolute}' });
  const cards = page.locator('.card');
  const box = async (a, b) => {
    const x = await cards.nth(a).boundingBox(); const y = await cards.nth(b).boundingBox();
    return { x: x.x, y: x.y, width: x.width, height: y.y + y.height - x.y };
  };
  await page.screenshot({ path: path.join(img, 'charts.png'), fullPage: true, clip: await box(0, 1) });
  await cards.nth(2).screenshot({ path: path.join(img, 'api-calls.png') });
  await page.close();
}

async function vscodeShots(tmp, workspace, projects) {
  const userData = path.join(tmp, 'ud');
  fs.mkdirSync(path.join(userData, 'User'), { recursive: true });
  fs.writeFileSync(path.join(userData, 'User', 'settings.json'), JSON.stringify({
    'trihmInspector.projectsDir': projects, 'workbench.colorTheme': 'Default Dark Modern', 'workbench.startupEditor': 'none',
    'window.commandCenter': false, 'chat.commandCenter.enabled': false, 'chat.disableAIFeatures': true,
    'workbench.secondarySideBar.defaultVisibility': 'hidden', 'telemetry.telemetryLevel': 'off', 'update.mode': 'none',
    'extensions.autoUpdate': false, 'git.enabled': false, 'window.dialogStyle': 'custom',
  }));
  const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(ELECTRON_|VSCODE_)/.test(k)));
  const app = await _electron.launch({
    executablePath: codeExe, env,
    args: [`--user-data-dir=${userData}`, `--extensions-dir=${path.join(tmp, 'exts')}`, `--extensionDevelopmentPath=${root}`,
      '--disable-workspace-trust', '--skip-welcome', '--skip-release-notes', '--disable-updates', workspace],
  });
  try {
    const page = await app.firstWindow();
    await (await app.browserWindow(page)).evaluate((w) => { w.unmaximize(); w.setContentSize(1440, 860); });
    const bar = (text) => page.locator('.statusbar-item', { hasText: text }).first();
    await bar('checkout-refactor').waitFor({ timeout: 60000 });
    await page.waitForTimeout(2500);
    await page.screenshot({ path: path.join(img, 'welcome.png'), clip: { x: 0, y: 30, width: 1440, height: 830 } });
    const run = async (command) => {
      await page.keyboard.press('Control+Shift+P');
      await page.locator('.quick-input-widget input').fill(`>${command}`);
      await page.waitForTimeout(700);
      await page.keyboard.press('Enter');
    };
    await run('Notifications: Clear All Notifications');
    await page.waitForTimeout(800);

    await bar('checkout-refactor').hover();
    const hover = page.locator('.monaco-hover:visible, .workbench-hover:visible').first();
    await hover.waitFor({ timeout: 15000 });
    await page.waitForTimeout(600);
    const h = await hover.boundingBox();
    const x = Math.max(0, Math.min(h.x - 120, 1440 - 760));
    await page.screenshot({ path: path.join(img, 'status-bar.png'), clip: { x, y: Math.max(0, h.y - 14), width: 1440 - x, height: 860 - Math.max(0, h.y - 14) } });
    await page.mouse.move(400, 200);

    await run('viettel.trihm: Cost per Prompt');
    await page.locator('.quick-input-widget .monaco-list-row').first().waitFor({ timeout: 15000 });
    await page.waitForTimeout(800);
    await page.screenshot({ path: path.join(img, 'cost-per-prompt.png'), clip: { x: 0, y: 30, width: 1440, height: 830 } });
    await page.keyboard.press('Escape');

    await run('viettel.trihm: Open Session Inspector');
    await page.waitForTimeout(3500);
    await run('View: Toggle Primary Side Bar Visibility');
    await page.waitForTimeout(2000);
    await page.screenshot({ path: path.join(img, 'overview.png'), clip: { x: 0, y: 30, width: 1440, height: 830 } });

    await run('viettel.trihm: About the Author');
    await page.locator('.monaco-dialog-box').waitFor({ timeout: 8000 }).then(async () => {
      await page.screenshot({ path: path.join(img, 'about.png'), clip: { x: 0, y: 30, width: 1440, height: 830 } });
      await page.keyboard.press('Escape');
    }).catch(() => console.log('about: native dialog, not captured'));
  } finally { await app.close(); }
}

(async () => {
  fs.mkdirSync(img, { recursive: true });
  fs.mkdirSync(path.join(root, 'media'), { recursive: true });
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'demo-'));
  const { workspace, projects, dir } = await prepare(tmp);
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const icon = await browser.newPage({ viewport: { width: 256, height: 256 } });
    await icon.setContent(ICON);
    await icon.screenshot({ path: path.join(root, 'media', 'icon.png'), omitBackground: true });
    await icon.close();
    await panelShots(browser, dir);
  } finally { await browser.close(); }
  await vscodeShots(tmp, workspace, projects);
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* VS Code may still hold a lock */ }
  console.log(fs.readdirSync(img).join(' '));
})().catch((e) => { console.error(e); process.exit(1); });
