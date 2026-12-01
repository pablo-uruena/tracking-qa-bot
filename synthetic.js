// Tráfico sintético para analyticsmaniac.com y la tienda Shopify analyticsfreak.
// Uso: node synthetic.js [maniac|shopify|all]
// Variables de entorno:
//   SESSIONS=6                 sesiones por web
//   SHOPIFY_PASSWORD=...       contraseña de la tienda (si está protegida)
//   HEADLESS=false             para ver el navegador en local
//   DRY_RUN_PURCHASE=true      llega al checkout pero no confirma la compra

const { chromium, devices } = require('playwright');

const SESSIONS = parseInt(process.env.SESSIONS || '6', 10);
const HEADLESS = process.env.HEADLESS !== 'false';
const DRY_RUN_PURCHASE = process.env.DRY_RUN_PURCHASE === 'true';

// Probabilidades del embudo (cada paso depende del anterior)
// FULL_FUNNEL=true fuerza el embudo completo (útil para probar)
const FUNNEL = process.env.FULL_FUNNEL === 'true'
  ? { pdp: 1, addToCart: 1, checkout: 1, purchase: 1 }
  : { pdp: 0.85, addToCart: 0.55, checkout: 0.6, purchase: 0.6 };
// Tarjeta de prueba: 4242... para Shopify Payments en modo test, '1' para Bogus Gateway
const TEST_CARD = process.env.TEST_CARD || '4242424242424242';
const ACCEPT_CONSENT = 0.8; // el resto rechaza (sirve para probar Consent Mode)

// Todo el tráfico va marcado para poder filtrarlo en GA4
const UTM_VARIANTS = [
  { utm_source: 'synthetic', utm_medium: 'bot', utm_campaign: 'weekly_test' },
  { utm_source: 'synthetic', utm_medium: 'cpc', utm_campaign: 'weekly_test_paid' },
  { utm_source: 'synthetic', utm_medium: 'email', utm_campaign: 'weekly_test_newsletter' },
];

const FIRST = ['Lucía', 'Mario', 'Carmen', 'Javier', 'Elena', 'Pablo', 'Sara', 'Diego'];
const LAST = ['García', 'López', 'Martín', 'Sánchez', 'Romero', 'Navarro', 'Ruiz'];
const CITIES = [['Madrid', '28001', 'Madrid'], ['Barcelona', '08001', 'Barcelona'], ['Valencia', '46001', 'Valencia'], ['Sevilla', '41001', 'Sevilla']];

const chance = (p) => Math.random() < p;
const pick = (a) => a[Math.floor(Math.random() * a.length)];
const pause = (page, min = 800, max = 2500) => page.waitForTimeout(min + Math.random() * (max - min));
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

function fakeCustomer() {
  const [city, cp, prov] = pick(CITIES);
  const n = pick(FIRST), l = pick(LAST);
  return {
    nombre: n, apellidos: l,
    email: `synthetic+${Date.now()}${Math.floor(Math.random() * 1000)}@example.com`,
    telefono: '600' + Math.floor(100000 + Math.random() * 899999),
    direccion: `Calle Prueba ${Math.floor(1 + Math.random() * 120)}`,
    ciudad: city, cp, provincia: prov,
  };
}

function withUtm(url) {
  const u = new URL(url);
  Object.entries(pick(UTM_VARIANTS)).forEach(([k, v]) => u.searchParams.set(k, v));
  return u.toString();
}

async function newSession(browser) {
  const mobile = chance(0.4);
  const base = mobile ? devices['iPhone 13'] : devices['Desktop Chrome'];
  const context = await browser.newContext({ ...base, locale: 'es-ES', timezoneId: 'Europe/Madrid' });
  const page = await context.newPage();
  return { context, page, mobile };
}

async function humanScroll(page) {
  for (let i = 0; i < 3; i++) {
    await page.mouse.wheel(0, 300 + Math.random() * 500);
    await pause(page, 300, 900);
  }
}

// ---------- analyticsmaniac.com (Next.js + Silktide + GTM) ----------
async function maniacConsent(page, accept) {
  const btn = page.locator(accept ? 'button.stcm-accept-all' : 'button.stcm-reject-all').first();
  if (await btn.isVisible({ timeout: 4000 }).catch(() => false)) await btn.click();
}

async function maniacSession(browser, i) {
  const { context, page, mobile } = await newSession(browser);
  const steps = [];
  try {
    const BASE = 'https://www.analyticsmaniac.com';
    const landing = pick(['/', '/', '/tienda', '/blog']);
    await page.goto(withUtm(BASE + landing), { waitUntil: 'domcontentloaded' });
    await maniacConsent(page, chance(ACCEPT_CONSENT));
    steps.push('landing ' + landing);
    await humanScroll(page);

    if (chance(0.3)) { // a veces pasa por el blog
      await page.goto(BASE + '/blog'); await pause(page); steps.push('blog');
      const post = page.locator('a[href^="/blog/"]').first();
      if (await post.count()) { await post.click(); await humanScroll(page); steps.push('post'); }
    }

    await page.goto(BASE + '/tienda'); await humanScroll(page); steps.push('PLP');
    if (!chance(FUNNEL.pdp)) return steps;

    const products = await page.locator('a[href^="/tienda/"]').evaluateAll((as) => [...new Set(as.map((a) => a.getAttribute('href')))]);
    if (!products.length) throw new Error('No hay productos en /tienda');
    await page.goto(BASE + pick(products)); await humanScroll(page); steps.push('PDP');
    if (!chance(FUNNEL.addToCart)) return steps;

    // Elige variantes al azar si existen (Grano/Molido, 250 g/1 kg)
    for (const pair of [['Grano', 'Molido'], ['250 g', '1 kg']]) {
      const b = page.getByRole('button', { name: pick(pair), exact: true });
      if (await b.count()) await b.first().click({ timeout: 3000 }).catch(() => {});
    }
    // Algunos productos no tienen botón de carrito (agotado, suscripción): la sesión termina en la ficha
    const addBtn = page.getByRole('button', { name: /añadir al carrito/i });
    if (!(await addBtn.count())) { steps.push('(sin botón de carrito)'); return steps; }
    await addBtn.first().click();
    await pause(page); steps.push('add_to_cart');

    await page.goto(BASE + '/carrito'); await pause(page); steps.push('cart');
    if (!chance(FUNNEL.checkout)) return steps;

    await page.getByRole('link', { name: /tramitar pedido/i }).click();
    await page.waitForURL('**/checkout'); await pause(page); steps.push('checkout');
    if (!chance(FUNNEL.purchase)) return steps;

    const c = fakeCustomer();
    for (const [name, value] of Object.entries(c)) {
      await page.fill(`main [name="${name}"]`, value);
      await page.waitForTimeout(150 + Math.random() * 300);
    }
    if (DRY_RUN_PURCHASE) { steps.push('purchase (dry run)'); return steps; }
    await page.getByRole('button', { name: /confirmar pedido/i }).click();
    await pause(page, 2000, 3500); steps.push('purchase');
    return steps;
  } finally {
    log(`[maniac #${i}] ${mobile ? 'móvil' : 'desktop'}: ${steps.join(' → ')}`);
    await context.close();
  }
}

// ---------- Shopify (tema estándar tipo Dawn) ----------
async function shopifyUnlock(page, base) {
  if (!page.url().includes('/password')) return;
  if (!process.env.SHOPIFY_PASSWORD) throw new Error('La tienda pide contraseña: define SHOPIFY_PASSWORD');
  await page.goto(base + '/password');
  const field = page.locator('input[name="password"]');
  if (!(await field.isVisible().catch(() => false))) {
    await page.getByRole('button', { name: /contraseña|password/i }).first().click().catch(() => {});
  }
  await field.fill(process.env.SHOPIFY_PASSWORD);
  await field.press('Enter');
  await page.waitForLoadState('domcontentloaded');
}

async function shopifyConsent(page, accept) {
  // Banner de privacidad de Shopify (Customer Privacy API)
  const sel = accept ? '#shopify-pc__banner__btn-accept' : '#shopify-pc__banner__btn-decline';
  const btn = page.locator(sel);
  if (await btn.isVisible({ timeout: 3000 }).catch(() => false)) await btn.click();
}

async function shopifySession(browser, i) {
  const { context, page, mobile } = await newSession(browser);
  const steps = [];
  try {
    const BASE = 'https://analyticsfreak.myshopify.com';
    await page.goto(withUtm(BASE + '/'), { waitUntil: 'domcontentloaded' });
    await shopifyUnlock(page, BASE);
    await shopifyConsent(page, chance(ACCEPT_CONSENT));
    steps.push('home'); await humanScroll(page);

    await page.goto(BASE + '/collections/all'); await humanScroll(page); steps.push('PLP');
    if (!chance(FUNNEL.pdp)) return steps;

    const SKIP = /gift-card|out-of-stock|selling-plans/;
    const products = (await page.locator('a[href*="/products/"]').evaluateAll((as) => [...new Set(as.map((a) => a.getAttribute('href').split('?')[0]))]))
      .filter((p) => !SKIP.test(p));
    if (!products.length) throw new Error('No hay productos en /collections/all');
    await page.goto(new URL(pick(products), BASE).toString()); await humanScroll(page); steps.push('PDP');
    if (!chance(FUNNEL.addToCart)) return steps;

    await page.locator('product-form button[name="add"], form[action*="/cart/add"] button[name="add"]').first().click();
    await pause(page, 1500, 3000); steps.push('add_to_cart');

    await page.goto(BASE + '/cart'); await pause(page); steps.push('cart');
    if (!chance(FUNNEL.checkout)) return steps;

    await page.locator('cart-items ~ * button[name="checkout"]:visible, main button[name="checkout"]:visible').first().click();
    await page.waitForURL(/\/checkouts\//, { timeout: 30000 }); await pause(page, 2000, 4000);
    steps.push('checkout');
    if (!chance(FUNNEL.purchase)) return steps;

    // Checkout de Shopify (one-page). Hay inputs ocultos de autofill con el mismo name: usamos :visible.
    const c = fakeCustomer();
    const fill = (name, v) => page.locator(`input[name="${name}"]:visible`).first().fill(v);
    await fill('email', c.email);
    await page.selectOption('select[name="countryCode"]', 'ES').catch(() => {});
    await fill('firstName', c.nombre);
    await fill('lastName', c.apellidos);
    await fill('address1', c.direccion);
    await fill('postalCode', c.cp);
    await fill('city', c.ciudad);
    await page.selectOption('select[name="zone"]', { label: c.provincia }).catch(() => {});
    await page.keyboard.press('Tab');
    await pause(page, 2500, 4000); // deja que carguen envío y pago

    // El checkout de Shopify bloquea el pago desde navegadores automatizados, así que la sesión
    // termina tras rellenar contacto y envío (dispara add_shipping_info). La compra completa
    // solo se intenta si SHOPIFY_PURCHASE=true.
    if (process.env.SHOPIFY_PURCHASE !== 'true') { steps.push('shipping_info'); return steps; }
    if (await page.getByText(/can.t accept payments|no puede aceptar pagos/i).first().isVisible().catch(() => false)) {
      throw new Error('La tienda no acepta pagos: activa Bogus Gateway o el modo test de Shopify Payments');
    }
    // Shopify Payments (modo test) o Bogus Gateway: los campos de tarjeta están en iframes de Shopify
    // Los iframes PCI de Shopify se identifican por su src (number-, expiry-, verification_value-, name-)
    const card = async (src, value) => {
      const input = page.frameLocator(`iframe[src*="checkout.pci.shopifyinc.com"][src*="${src}"]`).first().locator('input').first();
      await input.click({ timeout: 10000 });
      await input.pressSequentially(value, { delay: 60 });
    };
    await card('/number-', TEST_CARD);
    await card('/expiry-', '1230');
    await card('/verification_value-', '123');
    // El nombre del titular a veces es un iframe y a veces un input normal
    await card('/name-', `${c.nombre} ${c.apellidos}`).catch(async () => {
      const nameInput = page.locator('input[name="name"]:visible, input[autocomplete="cc-name"]:visible').first();
      if (await nameInput.count()) await nameInput.fill(`${c.nombre} ${c.apellidos}`);
    });
    await pause(page, 800, 1500);
    if (DRY_RUN_PURCHASE) { steps.push('purchase (dry run)'); return steps; }
    await page.locator('#checkout-pay-button').click();
    await page.waitForURL(/thank[-_]you|orders/, { timeout: 45000 });
    steps.push('purchase');
    return steps;
  } catch (e) {
    // Diagnóstico: captura y mensajes de error visibles en la página
    await page.screenshot({ path: `fail-shopify-${i}.png`, fullPage: true }).catch(() => {});
    const alerts = await page.locator('[role="alert"], [aria-invalid="true"], [id*="error" i]').allInnerTexts().catch(() => []);
    log(`[shopify #${i}] URL: ${page.url().split('?')[0]}`);
    if (alerts.length) log(`[shopify #${i}] Avisos en página: ${alerts.filter(Boolean).join(' | ').slice(0, 500)}`);
    const frames = page.frames().map((f) => f.url().split('?')[0]).filter((u) => u && !u.startsWith('about'));
    log(`[shopify #${i}] iframes: ${frames.slice(0, 8).join(', ')}`);
    throw e;
  } finally {
    log(`[shopify #${i}] ${mobile ? 'móvil' : 'desktop'}: ${steps.join(' → ')}`);
    await context.close();
  }
}

(async () => {
  const target = process.argv[2] || 'all';
  const browser = await chromium.launch({ headless: HEADLESS });
  let ok = 0, fail = 0;
  const run = async (fn, name) => {
    for (let i = 1; i <= SESSIONS; i++) {
      try { await fn(browser, i); ok++; } catch (e) { fail++; log(`[${name} #${i}] ERROR: ${e.message.split('\n')[0]}`); }
    }
  };
  if (target === 'all' || target === 'maniac') await run(maniacSession, 'maniac');
  if (target === 'all' || target === 'shopify') await run(shopifySession, 'shopify');
  await browser.close();
  log(`Hecho: ${ok} sesiones OK, ${fail} con error`);
  process.exit(fail && !ok ? 1 : 0);
})();
