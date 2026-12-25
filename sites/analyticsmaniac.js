// Example of a custom adapter: analyticsmaniac.com, a Next.js demo shop with a
// Silktide cookie banner and GTM. Use it as a reference for your own site.

const { config, chance, pick, pause, fakeCustomer, withUtm, humanScroll, handleConsent } = require('../src/core');

const BASE = 'https://www.analyticsmaniac.com';

module.exports = {
  name: 'analyticsmaniac',
  aliases: ['maniac'],

  async run(page, steps, { ga4 } = {}) {
    const landing = pick(['/', '/', '/tienda', '/blog']);
    await page.goto(withUtm(BASE + landing), { waitUntil: 'domcontentloaded' });
    await handleConsent(page, { accept: 'button.stcm-accept-all', reject: 'button.stcm-reject-all' });
    steps.push('landing ' + landing);
    await humanScroll(page);

    if (chance(0.3)) { // some sessions read the blog first
      await page.goto(BASE + '/blog'); await pause(page); steps.push('blog');
      const post = page.locator('a[href^="/blog/"]').first();
      if (await post.count()) { await post.click(); await humanScroll(page); steps.push('post'); }
    }

    await page.goto(BASE + '/tienda'); await humanScroll(page); steps.push('PLP');
    if (!chance(config.funnel.pdp)) return;

    const products = await page.locator('a[href^="/tienda/"]').evaluateAll(
      (as) => [...new Set(as.map((a) => a.getAttribute('href')))],
    );
    if (!products.length) throw new Error('No products found in /tienda');
    await page.goto(BASE + pick(products)); await humanScroll(page); steps.push('PDP');
    if (!chance(config.funnel.addToCart)) return;

    // Pick random variants when the product has them
    for (const pair of [['Grano', 'Molido'], ['250 g', '1 kg']]) {
      const b = page.getByRole('button', { name: pick(pair), exact: true });
      if (await b.count()) await b.first().click({ timeout: 3000 }).catch(() => {});
    }
    // Some products have no add-to-cart button (sold out, subscription): the session ends on the PDP
    // The button text depends on the A/B test cta-buybox: control / test
    const addBtn = page.getByRole('button', { name: /añadir al carrito|lo quiero/i });
    if (!(await addBtn.count())) { steps.push('(no add-to-cart button)'); return; }
    const clickedAt = Date.now();
    await addBtn.first().click();
    steps.push('add_to_cart');
    // Tracking check: the click must reach GA4, not just the dataLayer
    if (ga4) { const hit = await ga4.expect(page, 'add_to_cart', clickedAt); steps.push(`GA4 add_to_cart ✓ (${hit.via})`); }
    await pause(page);

    await page.goto(BASE + '/carrito'); await pause(page); steps.push('cart');
    if (!chance(config.funnel.checkout)) return;

    // On mobile a late cookie banner or sticky element can cover the link; if the
    // click doesn't go through, open the checkout URL directly.
    await page.getByRole('link', { name: /tramitar pedido/i }).first().click({ timeout: 8000 })
      .catch(() => page.goto(BASE + '/checkout'));
    await page.waitForURL('**/checkout'); await pause(page); steps.push('checkout');
    if (!chance(config.funnel.purchase)) return;

    // Checkout form field names on this site
    const c = fakeCustomer();
    const fields = {
      nombre: c.firstName, apellidos: c.lastName, email: c.email, telefono: c.phone,
      direccion: c.address, ciudad: c.city, cp: c.postalCode, provincia: c.province,
    };
    for (const [name, value] of Object.entries(fields)) {
      await page.fill(`main [name="${name}"]`, value);
      await page.waitForTimeout(150 + Math.random() * 300);
    }
    if (config.dryRunPurchase) { steps.push('purchase (dry run)'); return; }
    await page.getByRole('button', { name: /confirmar pedido/i }).click();
    await pause(page, 2000, 3500); steps.push('purchase');
  },
};
