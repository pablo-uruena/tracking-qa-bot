// Generic adapter for Shopify stores using Dawn (or a Dawn-based theme).
// Point it at your own store with SHOPIFY_URL; no code changes needed.
//
//   SHOPIFY_URL=https://your-store.myshopify.com
//   SHOPIFY_PASSWORD=...     storefront password, if the store is locked
//   SHOPIFY_PURCHASE=true    also try to pay (see note below)
//   TEST_CARD=...            4242424242424242 for Shopify Payments test mode, '1' for Bogus Gateway

const { config, chance, pick, pause, fakeCustomer, withUtm, humanScroll, handleConsent } = require('../src/core');

const BASE = (process.env.SHOPIFY_URL || 'https://analyticsfreak.myshopify.com').replace(/\/$/, '');
const TEST_CARD = process.env.TEST_CARD || '4242424242424242';
// Products we never want in the funnel.
const SKIP = /gift-card|out-of-stock|selling-plans/;

async function unlock(page) {
  if (!page.url().includes('/password')) return;
  if (!process.env.SHOPIFY_PASSWORD) throw new Error('The store is password protected: set SHOPIFY_PASSWORD');
  await page.goto(BASE + '/password');
  const field = page.locator('input[name="password"]');
  if (!(await field.isVisible().catch(() => false))) {
    await page.getByRole('button', { name: /contraseña|password/i }).first().click().catch(() => {});
  }
  await field.fill(process.env.SHOPIFY_PASSWORD);
  await field.press('Enter');
  await page.waitForLoadState('domcontentloaded');
}

async function pay(page, c) {
  if (await page.getByText(/can.t accept payments|no puede aceptar pagos/i).first().isVisible().catch(() => false)) {
    throw new Error('The store cannot accept payments: enable Bogus Gateway or Shopify Payments test mode');
  }
  // Card fields live in Shopify's PCI iframes, identified by their src.
  const card = async (src, value) => {
    const input = page.frameLocator(`iframe[src*="checkout.pci.shopifyinc.com"][src*="${src}"]`).first().locator('input').first();
    await input.click({ timeout: 10000 });
    await input.pressSequentially(value, { delay: 60 });
  };
  await card('/number-', TEST_CARD);
  await card('/expiry-', '1230');
  await card('/verification_value-', '123');
  // The cardholder name is sometimes an iframe and sometimes a plain input.
  await card('/name-', `${c.firstName} ${c.lastName}`).catch(async () => {
    const nameInput = page.locator('input[name="name"]:visible, input[autocomplete="cc-name"]:visible').first();
    if (await nameInput.count()) await nameInput.fill(`${c.firstName} ${c.lastName}`);
  });
  await pause(page, 800, 1500);
}

module.exports = {
  name: 'shopify-dawn',
  aliases: ['shopify'],

  async run(page, steps) {
    await page.goto(withUtm(BASE + '/'), { waitUntil: 'domcontentloaded' });
    await unlock(page);
    // Shopify's own privacy banner (Customer Privacy API).
    await handleConsent(page, { accept: '#shopify-pc__banner__btn-accept', reject: '#shopify-pc__banner__btn-decline' }, 3000);
    steps.push('home');
    await humanScroll(page);

    await page.goto(BASE + '/collections/all'); await humanScroll(page); steps.push('PLP');
    if (!chance(config.funnel.pdp)) return;

    const products = (await page.locator('a[href*="/products/"]').evaluateAll(
      (as) => [...new Set(as.map((a) => a.getAttribute('href').split('?')[0]))],
    )).filter((p) => !SKIP.test(p));
    if (!products.length) throw new Error('No products found in /collections/all');
    await page.goto(new URL(pick(products), BASE).toString()); await humanScroll(page); steps.push('PDP');
    if (!chance(config.funnel.addToCart)) return;

    await page.locator('product-form button[name="add"], form[action*="/cart/add"] button[name="add"]').first().click();
    await pause(page, 1500, 3000); steps.push('add_to_cart');

    await page.goto(BASE + '/cart'); await pause(page); steps.push('cart');
    if (!chance(config.funnel.checkout)) return;

    await page.locator('cart-items ~ * button[name="checkout"]:visible, main button[name="checkout"]:visible').first().click();
    await page.waitForURL(/\/checkouts\//, { timeout: 30000 }); await pause(page, 2000, 4000);
    steps.push('checkout');
    if (!chance(config.funnel.purchase)) return;

    // One-page checkout. Hidden autofill inputs share the same names, hence :visible.
    const c = fakeCustomer();
    const fill = (name, v) => page.locator(`input[name="${name}"]:visible`).first().fill(v);
    await fill('email', c.email);
    await page.selectOption('select[name="countryCode"]', 'ES').catch(() => {});
    await fill('firstName', c.firstName);
    await fill('lastName', c.lastName);
    await fill('address1', c.address);
    await fill('postalCode', c.postalCode);
    await fill('city', c.city);
    await page.selectOption('select[name="zone"]', { label: c.province }).catch(() => {});
    await page.keyboard.press('Tab');
    await pause(page, 2500, 4000); // let shipping and payment methods load

    // Shopify's checkout often blocks payment from automated browsers, so by default the
    // session ends after contact + shipping (fires add_shipping_info). Set SHOPIFY_PURCHASE=true
    // to also attempt the payment.
    if (process.env.SHOPIFY_PURCHASE !== 'true') { steps.push('shipping_info'); return; }
    await pay(page, c);
    if (config.dryRunPurchase) { steps.push('purchase (dry run)'); return; }
    await page.locator('#checkout-pay-button').click();
    await page.waitForURL(/thank[-_]you|orders/, { timeout: 45000 });
    steps.push('purchase');
  },

  // Extra diagnostics when a session fails (the screenshot is saved by the runner).
  async onError(page, log, i) {
    const alerts = await page.locator('[role="alert"], [aria-invalid="true"], [id*="error" i]').allInnerTexts().catch(() => []);
    if (alerts.length) log(`[shopify-dawn #${i}] Alerts on page: ${alerts.filter(Boolean).join(' | ').slice(0, 500)}`);
    const frames = page.frames().map((f) => f.url().split('?')[0]).filter((u) => u && !u.startsWith('about'));
    log(`[shopify-dawn #${i}] iframes: ${frames.slice(0, 8).join(', ')}`);
  },
};
