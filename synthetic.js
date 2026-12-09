// tracking-qa-bot: synthetic e-commerce traffic for testing GA4 / GTM / sGTM setups.
// Usage: node synthetic.js [site[,site...]|all]
// Each site is a module in sites/ (see sites/_template.js).

const fs = require('fs');
const path = require('path');
const { chromium } = require('playwright');
const { config, log, newSession, TrackingError } = require('./src/core');

const SITES_DIR = path.join(__dirname, 'sites');
const sites = fs.readdirSync(SITES_DIR)
  .filter((f) => f.endsWith('.js') && !f.startsWith('_'))
  .map((f) => require(path.join(SITES_DIR, f)));

function resolve(name) {
  const site = sites.find((s) => s.name === name || (s.aliases || []).includes(name));
  if (!site) throw new Error(`Unknown site "${name}". Available: ${sites.map((s) => s.name).join(', ')}`);
  return site;
}

async function runSession(browser, site, i) {
  const { context, page, mobile, ga4 } = await newSession(browser);
  const steps = [];
  try {
    await site.run(page, steps, { ga4 });
  } catch (e) {
    await page.screenshot({ path: `fail-${site.name}-${i}.png`, fullPage: true }).catch(() => {});
    log(`[${site.name} #${i}] URL: ${page.url().split('?')[0]}`);
    if (site.onError) await site.onError(page, log, i).catch(() => {});
    throw e;
  } finally {
    log(`[${site.name} #${i}] ${mobile ? 'mobile' : 'desktop'}: ${steps.join(' → ')}`);
    await context.close();
  }
}

(async () => {
  const arg = process.argv[2] || 'all';
  const targets = arg === 'all' ? sites : arg.split(',').map((s) => resolve(s.trim()));
  const browser = await chromium.launch({ headless: config.headless });
  let ok = 0, fail = 0, tracking = 0;
  for (const site of targets) {
    for (let i = 1; i <= config.sessions; i++) {
      try { await runSession(browser, site, i); ok++; } catch (e) {
        fail++;
        if (e instanceof TrackingError) tracking++;
        log(`[${site.name} #${i}] ERROR: ${e.message.split('\n')[0]}`);
        // Playwright explains blocked clicks further down the message (e.g. a banner covering the button)
        const blocker = e.message.split('\n').find((l) => l.includes('intercepts pointer events'));
        if (blocker) log(`[${site.name} #${i}] ${blocker.trim().slice(0, 300)}`);
      }
    }
  }
  await browser.close();
  log(`Done: ${ok} sessions OK, ${fail} failed (${tracking} tracking checks)`);
  // A failed tracking check always fails the run; site hiccups only if nothing worked.
  process.exit(tracking || (fail && !ok) ? 1 : 0);
})().catch((e) => { console.error(e.message); process.exit(1); });
