'use strict';
// node scripts/smoke.cjs : price table + parsing checks on synthetic data.
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const core = require('../core');
const { writeDemo } = require('./demo-data.cjs');

(async () => {
  // Expected list prices (input, output, cache read) per model id.
  const want = {
    'claude-fable-5-2': [8, 40, 0.2], 'claude-fable-5-1': [10, 50, 0.25], 'claude-fable-5': [10, 50, 1],
    'claude-opus-5-6': [4, 20, 0.2], 'claude-opus-5-5': [4, 20, 0.2], 'claude-opus-5': [5, 25, 0.5], 'claude-opus-5-20260101': [5, 25, 0.5],
    'claude-opus-4-8': [5, 25, 0.5], 'claude-opus-4-1-20250805': [15, 75, 1.5], 'claude-opus-4-20250514': [15, 75, 1.5],
    'claude-sonnet-5-6': [2, 10, 0.1], 'claude-sonnet-5-5': [2, 10, 0.1], 'claude-sonnet-5': [2, 10, 0.2],
    'claude-sonnet-4-6': [3, 15, 0.3], 'claude-sonnet-4-20250514': [3, 15, 0.3],
    'claude-haiku-5-5': [0.1, 0.5, 0.01], 'claude-haiku-4-5-20251001': [1, 5, 0.1],
  };
  for (const [id, [inp, out, cr]] of Object.entries(want)) {
    const p = core.priceOf(id);
    assert.deepStrictEqual([p.inp, p.out, p.cr, !!p.estimated], [inp, out, cr, false], id);
  }
  assert.ok(core.priceOf('claude-opus-9').estimated, 'unknown model is flagged');
  const long = core.callCost({ input_tokens: 150000 }, core.priceOf('claude-haiku-5-5'));
  assert.ok(Math.abs(long.total - 0.075) < 1e-9, 'Haiku 5.5 long tier');

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'inspector-'));
  const dir = writeDemo(tmp, 'C:\\demo\\shop-web');
  for (const f of fs.readdirSync(dir)) {
    const s = new core.Session(path.join(dir, f));
    await s.update();
    const sum = s.summary();
    const r = core.render(sum, { warn: 250000, danger: 300000 }, Date.now(), core.shortName(s));
    assert.ok(sum.total.total > 0 && !sum.estimated && sum.prompts > 0);
    const payload = core.buildPayload(s, [], { warn: 250000, danger: 300000 });
    assert.ok(payload.calls.length > 0);
    console.log(r.level.padEnd(6), r.text, '| session', core.money(sum.total.total));
  }
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log('smoke: OK');
})().catch((e) => { console.error(e); process.exit(1); });
