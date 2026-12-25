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

// Thrown when a tracking check fails (as opposed to the site itself failing).
class TrackingError extends Error {}

// Stape's Custom Loader hides GA4 requests: /metrics/g/collect?v=2... becomes
// /metrics/<id>?<key>=<base64 of "/g/collect?v=2...">. Returns the real URL of
// the GA4 hit, or null if the request is not one.
function ga4Url(raw) {
  let u;
  try { u = new URL(raw); } catch (e) { return null; }
  if (/\/g\/collect/.test(u.pathname)) return u;
  for (const v of u.searchParams.values()) {
    // An unescaped "+" in the base64 value is read as a space.
    const path = Buffer.from(v.replace(/ /g, '+'), 'base64').toString('utf8');
    if (/^\/g\/collect\?/.test(path)) return new URL(path, u.origin);
  }
  return null;
}

// Records every GA4 event that leaves the browser, whichever way it goes:
// - normal requests from the page or its iframes;
// - the Google tag service worker used by server-side GTM (sw_iframe.html).
//   Those requests are not made by the page, so we also listen to the message
//   the service worker sends back to its about:blank iframe with the request.
// Batched requests carry one event per line in the body.
async function trackGa4(context) {
  const events = [];
  const parse = (url, body, via) => {
    const hit = ga4Url(url);
    if (!hit) return;
    let fromBody = [];
    try {
      fromBody = (body || '').split('\n').map((l) => new URLSearchParams(l).get('en')).filter(Boolean);
    } catch (e) { /* not a GA4 body */ }
    const names = fromBody.length ? fromBody : [hit.searchParams.get('en')];
    names.filter(Boolean).forEach((en) => events.push({ en, via, t: Date.now() }));
  };
  context.on('request', (req) => parse(req.url(), req.postData(), req.serviceWorker() ? 'service worker' : 'page'));
  await context.exposeBinding('__qaGa4', (_src, url, body) => parse(url, body, 'service worker'));
  await context.addInitScript(() => {
    if (window !== window.top) return;
    const seen = {};
    const onMsg = (e) => {
      const d = e.data;
      const p = d && d.type === 1 && d.command && d.command.params;
      if (!p || typeof p.url !== 'string') return; // parse() keeps only GA4 hits
      const k = d.clientId + ':' + d.requestId;
      if (seen[k]) return;
      seen[k] = 1;
      window.__qaGa4(p.url, typeof p.body === 'string' ? p.body : '');
    };
    const watch = () => {
      for (const f of document.getElementsByTagName('iframe')) {
        try {
          const w = f.contentWindow;
          if (!w || w.__qaWatched) continue;
          w.__qaWatched = true;
          w.addEventListener('message', onMsg, true);
        } catch (e) { /* cross-origin iframe */ }
      }
    };
    document.addEventListener('DOMContentLoaded', () => {
      new MutationObserver(watch).observe(document.documentElement, { childList: true, subtree: true });
    });
    setInterval(watch, 500);
  });

  return {
    events,
    // Resolves once GA4 has sent `name` after `since`; throws a TrackingError otherwise.
    async expect(page, name, since, timeout = 10000) {
      const end = Date.now() + timeout;
      while (Date.now() < end) {
        const hit = events.find((e) => e.en === name && e.t >= since);
        if (hit) return hit;
        await page.waitForTimeout(250);
      }
      const sent = [...new Set(events.filter((e) => e.t >= since).map((e) => e.en))].join(', ') || 'nothing';
      throw new TrackingError(`GA4 did not send "${name}" within ${timeout / 1000}s (sent since: ${sent})`);
    },
  };
}

async function newSession(browser) {
  const mobile = chance(config.mobileShare);
  const base = mobile ? devices['iPhone 13'] : devices['Desktop Chrome'];
  const context = await browser.newContext({ ...base, locale: config.locale, timezoneId: config.timezoneId });
  const ga4 = await trackGa4(context);
  const page = await context.newPage();
  return { context, page, mobile, ga4 };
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
  config, chance, pick, pause, log, fakeCustomer, withUtm, newSession, humanScroll, handleConsent, TrackingError, ga4Url,
};
