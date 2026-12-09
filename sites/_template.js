// Template for your own site. Copy it to sites/my-site.js, change the URLs and
// selectors, and run: node synthetic.js my-site
//
// Every step is optional: drop the ones your site doesn't have. Use
// config.funnel probabilities so the data looks like a real funnel, and push a
// label to `steps` after each step so the log shows how far each session got.

const { config, chance, pick, pause, fakeCustomer, withUtm, humanScroll, handleConsent } = require('../src/core');

const BASE = 'https://www.example.com';

module.exports = {
  name: 'my-site', // what you pass on the command line
  aliases: [],

  async run(page, steps, { ga4 } = {}) {
    // 1. Landing (tagged with UTMs) + cookie banner
    await page.goto(withUtm(BASE + '/'), { waitUntil: 'domcontentloaded' });
    await handleConsent(page, { accept: '#accept-cookies', reject: '#reject-cookies' });
    steps.push('home');
    await humanScroll(page);

    // 2. Product list
    await page.goto(BASE + '/products'); await humanScroll(page); steps.push('PLP');
    if (!chance(config.funnel.pdp)) return;

    // 3. Product page: pick a random product link
    const products = await page.locator('a[href^="/products/"]').evaluateAll(
      (as) => [...new Set(as.map((a) => a.getAttribute('href')))],
    );
    await page.goto(BASE + pick(products)); await humanScroll(page); steps.push('PDP');
    if (!chance(config.funnel.addToCart)) return;

    // 4. Add to cart, and check that the click actually reached GA4
    const clickedAt = Date.now();
    await page.getByRole('button', { name: /add to cart/i }).first().click();
    steps.push('add_to_cart');
    if (ga4) await ga4.expect(page, 'add_to_cart', clickedAt); // fails the run if GA4 never sends it
    await pause(page);

    // 5. Cart → checkout
    await page.goto(BASE + '/cart'); await pause(page); steps.push('cart');
    if (!chance(config.funnel.checkout)) return;
    await page.getByRole('link', { name: /checkout/i }).click();
    steps.push('checkout');
    if (!chance(config.funnel.purchase)) return;

    // 6. Fill the form with a fake customer (@example.com emails) and buy
    const c = fakeCustomer();
    await page.fill('input[name="email"]', c.email);
    await page.fill('input[name="name"]', `${c.firstName} ${c.lastName}`);
    if (config.dryRunPurchase) { steps.push('purchase (dry run)'); return; }
    await page.getByRole('button', { name: /place order/i }).click();
    steps.push('purchase');
  },
};
