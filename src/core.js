// Shared building blocks for every site adapter: config, randomness, fake
// customers, UTM tagging and browser sessions.

const { devices } = require('playwright');

const env = process.env;

const config = {
  sessions: parseInt(env.SESSIONS || '6', 10),
  headless: env.HEADLESS !== 'false',
  dryRunPurchase: env.DRY_RUN_PURCHASE === 'true',
  // Share of sessions that accept the cookie banner (the rest reject it).
  // Useful to check that Consent Mode behaves as expected.
  acceptConsent: parseFloat(env.ACCEPT_CONSENT || '0.8'),
  mobileShare: parseFloat(env.MOBILE_SHARE || '0.4'),
  locale: env.LOCALE || 'es-ES',
  timezoneId: env.TIMEZONE || 'Europe/Madrid',
  utmSource: env.UTM_SOURCE || 'synthetic',
  // Funnel probabilities: each step only happens if the previous one did.
  // FULL_FUNNEL=true forces every session to the end (handy when testing).
  funnel: env.FULL_FUNNEL === 'true'
    ? { pdp: 1, addToCart: 1, checkout: 1, purchase: 1 }
    : { pdp: 0.85, addToCart: 0.55, checkout: 0.6, purchase: 0.6 },
};

// Every session is tagged so it can be filtered out (or isolated) in GA4.
const UTM_VARIANTS = [
  { utm_medium: 'bot', utm_campaign: 'synthetic_test' },
  { utm_medium: 'cpc', utm_campaign: 'synthetic_test_paid' },
  { utm_medium: 'email', utm_campaign: 'synthetic_test_newsletter' },
];

const FIRST = ['Lucía', 'Mario', 'Carmen', 'Javier', 'Elena', 'Pablo', 'Sara', 'Diego'];
const LAST = ['García', 'López', 'Martín', 'Sánchez', 'Romero', 'Navarro', 'Ruiz'];
const CITIES = [
  ['Madrid', '28001', 'Madrid'],
  ['Barcelona', '08001', 'Barcelona'],
  ['Valencia', '46001', 'Valencia'],
  ['Sevilla', '41001', 'Sevilla'],
];

const chance = (p) => Math.random() < p;
const pick = (a) => a[Math.floor(Math.random() * a.length)];
const pause = (page, min = 800, max = 2500) => page.waitForTimeout(min + Math.random() * (max - min));
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

// Fake buyer. Emails always use @example.com (reserved domain, never delivered).
function fakeCustomer() {
  const [city, postalCode, province] = pick(CITIES);
  return {
    firstName: pick(FIRST),
    lastName: pick(LAST),
    email: `synthetic+${Date.now()}${Math.floor(Math.random() * 1000)}@example.com`,
    phone: '600' + Math.floor(100000 + Math.random() * 899999),
    address: `Calle Prueba ${Math.floor(1 + Math.random() * 120)}`,
    city,
    postalCode,
    province,
  };
}

function withUtm(url) {
  const u = new URL(url);
  u.searchParams.set('utm_source', config.utmSource);
  Object.entries(pick(UTM_VARIANTS)).forEach(([k, v]) => u.searchParams.set(k, v));
  return u.toString();
}

async function newSession(browser) {
  const mobile = chance(config.mobileShare);
  const base = mobile ? devices['iPhone 13'] : devices['Desktop Chrome'];
  const context = await browser.newContext({ ...base, locale: config.locale, timezoneId: config.timezoneId });
  const page = await context.newPage();
  return { context, page, mobile };
}

async function humanScroll(page) {
  for (let i = 0; i < 3; i++) {
    await page.mouse.wheel(0, 300 + Math.random() * 500);
    await pause(page, 300, 900);
  }
}

// Clicks the accept/reject button of a cookie banner if it shows up.
async function handleConsent(page, { accept, reject }, timeout = 4000) {
  const selector = chance(config.acceptConsent) ? accept : reject;
  if (!selector) return;
  const btn = page.locator(selector).first();
  if (await btn.isVisible({ timeout }).catch(() => false)) await btn.click();
}

module.exports = {
  config, chance, pick, pause, log, fakeCustomer, withUtm, newSession, humanScroll, handleConsent,
};
