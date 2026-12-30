'use strict';
// Writes synthetic Claude Code sessions (no real data) for screenshots and smoke tests.
// node scripts/demo-data.cjs <projectsDir> <workspaceFolder>
const fs = require('fs');
const path = require('path');
const { encodeProjectDir } = require('../core');

function session({ file, title, model, startMinAgo, prompts, startCtx, compactBefore }) {
  const lines = [];
  let t = Date.now() - startMinAgo * 60e3;
  let ctx = startCtx;
  let n = 0;
  const at = () => new Date(t).toISOString();
  const push = (o) => lines.push(JSON.stringify(o));
  push({ type: 'custom-title', customTitle: title, timestamp: at() });
  prompts.forEach(([text, steps, gapMin], pi) => {
    t += gapMin * 60e3;
    if (pi === compactBefore) { push({ type: 'system', subtype: 'compact_boundary', timestamp: at() }); ctx = 42000; }
    push({ type: 'user', timestamp: at(), message: { content: text } });
    steps.forEach(([tool, hint, resultChars, output]) => {
      n++;
      t += (6 + (n % 5) * 7) * 1000;
      const id = `${title}-${n}`;
      const write = 1800 + Math.round(resultChars / 4);
      const content = tool ? [{ type: 'tool_use', id: `tu-${id}`, name: tool, input: { description: hint } }] : [{ type: 'text', text: 'Done.' }];
      push({ type: 'assistant', timestamp: at(), requestId: `req-${id}`, message: { id: `msg-${id}`, model, content, usage: {
        input_tokens: 4, output_tokens: output, cache_read_input_tokens: ctx, cache_creation_input_tokens: write,
        cache_creation: { ephemeral_1h_input_tokens: write } } } });
      ctx += write + output;
      if (tool) push({ type: 'user', timestamp: at(), message: { content: [{ type: 'tool_result', tool_use_id: `tu-${id}`, content: 'x'.repeat(resultChars) }] } });
    });
  });
  fs.writeFileSync(file, lines.join('\n') + '\n');
}

const read = (f, c = 9000) => ['Read', f, c, 220];
const grep = (p) => ['Grep', p, 2600, 180];
const edit = (f) => ['Edit', f, 300, 1900];
const bash = (d, c = 4200) => ['Bash', d, c, 420];
const answer = [null, '', 0, 1300];

function writeDemo(projectsDir, workspace) {
  const dir = path.join(projectsDir, encodeProjectDir(workspace));
  fs.mkdirSync(dir, { recursive: true });
  session({
    file: path.join(dir, '7f3a91c2-1111-4a10-9c00-000000000001.jsonl'), title: 'checkout-refactor', model: 'claude-opus-5-6',
    startMinAgo: 95, startCtx: 148000, compactBefore: 7,
    prompts: [
      ['Explain how the checkout flow is wired', [grep('CheckoutService'), read('src/checkout/checkout.service.ts', 22000), read('src/checkout/cart.store.ts'), answer], 0],
      ['Extract the price calculation into a pure function', [read('src/checkout/price.ts'), edit('src/checkout/price.ts'), edit('src/checkout/checkout.service.ts'), bash('Run unit tests', 12000), answer], 4],
      ['Tests fail on discounted items, please fix', [bash('Run the failing spec', 26000), read('src/checkout/price.spec.ts', 18000), edit('src/checkout/price.ts'), bash('Run unit tests again'), answer], 5],
      ['Add rounding rules for multiple currencies', [grep('currency'), read('src/shared/money.ts', 14000), edit('src/shared/money.ts'), edit('src/shared/money.spec.ts'), bash('Run unit tests'), bash('Lint the project', 3000), answer], 7],
      ['Why is the bundle so large now?', [bash('Build with stats', 48000), bash('List largest chunks', 30000), read('angular.json', 16000), answer], 6],
      ['Lazy load the payment providers', [grep('PaymentProvider'), read('src/app/routes.ts'), edit('src/app/routes.ts'), edit('src/checkout/payment.ts'), bash('Build again', 22000), answer], 8],
      ['Write the changelog entry', [bash('Show recent commits', 6000), edit('CHANGELOG.md'), answer], 5],
      ['Now review the whole diff for bugs', [bash('Show diff', 52000), read('src/checkout/payment.ts', 20000), edit('src/checkout/payment.ts'), bash('Run unit tests'), answer], 9],
      ['Add an integration test for the happy path', [read('e2e/checkout.spec.ts', 12000), edit('e2e/checkout.spec.ts'), bash('Run e2e test', 24000), edit('e2e/checkout.spec.ts'), bash('Run e2e test', 8000), answer], 11],
      ['Summarise what changed for the pull request', [bash('Show diff stats', 5000), answer], 6],
    ],
  });
  session({
    file: path.join(dir, 'b21d44e9-2222-4a10-9c00-000000000002.jsonl'), title: 'fix-login-redirect', model: 'claude-sonnet-5-6',
    startMinAgo: 24, startCtx: 96000, compactBefore: -1,
    prompts: [
      ['Users land on a blank page after login', [grep('redirectUrl'), read('src/auth/auth.guard.ts'), read('src/auth/login.component.ts', 15000), answer], 0],
      ['Fix it and keep the query string', [edit('src/auth/auth.guard.ts'), bash('Run auth specs', 9000), answer], 9],
      ['Also handle an expired session', [read('src/auth/session.service.ts'), edit('src/auth/session.service.ts'), bash('Run auth specs'), answer], 8],
    ],
  });
  session({
    file: path.join(dir, 'c90e10aa-3333-4a10-9c00-000000000003.jsonl'), title: 'docs-onboarding', model: 'claude-sonnet-5-6',
    startMinAgo: 100, startCtx: 236000, compactBefore: -1,
    prompts: [
      ['Draft an onboarding guide for new developers', [read('README.md', 30000), read('docs/architecture.md', 41000), edit('docs/onboarding.md'), answer], 0],
      ['Add a troubleshooting section', [grep('TODO'), read('docs/faq.md', 39000), edit('docs/onboarding.md'), answer], 16],
    ],
  });
  return dir;
}

module.exports = { writeDemo };
if (require.main === module) console.log(writeDemo(process.argv[2], process.argv[3]));
