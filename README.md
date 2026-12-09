# tracking-qa-bot

[![Weekly QA run](https://github.com/pablo-uruena/tracking-qa-bot/actions/workflows/synthetic.yml/badge.svg?branch=main)](https://github.com/pablo-uruena/tracking-qa-bot/actions/workflows/synthetic.yml)

**Synthetic e-commerce traffic to test your GA4, GTM and server-side GTM setup, without clicking through your own shop by hand.**

Headless browsers ([Playwright](https://playwright.dev)) walk realistic shopping journeys on your test site (landing → product list → product page → add to cart → checkout → purchase), so your tags, dataLayer and server-side container get fresh events to validate every week.

```
08:00:12 [shopify-dawn #1] desktop: home → PLP → PDP → add_to_cart → cart → checkout → shipping_info
08:00:41 [shopify-dawn #2] mobile: home → PLP
08:01:03 [analyticsmaniac #1] desktop: landing /tienda → PLP → PDP → add_to_cart → cart → checkout → purchase
08:01:30 Done: 12 sessions OK, 0 failed
```

## Why

- **Catch broken tracking early.** A theme update or a GTM publish can silently break `add_to_cart` or `purchase`. Scheduled synthetic sessions keep data flowing so you notice the gap in GA4 or BigQuery.
- **Check that events actually reach GA4.** An adapter can assert that a step sent its GA4 event, e.g. `await ga4.expect(page, 'add_to_cart', clickedAt)`. Requests are read whichever way they leave the browser, including the Google tag service worker that server-side GTM uses (`sw_iframe.html`), which DevTools-style page hooks miss. A failed check fails the run, so the weekly workflow goes red.
- **Test without real customers.** Demo shops, staging stores and new setups have no traffic. This gives them some.
- **Realistic shape.** Random funnel drop-off, desktop/mobile mix, several UTM mediums, and a share of sessions that **reject cookies**, so you can check Consent Mode too.

## Quick start

```bash
git clone https://github.com/pablo-uruena/tracking-qa-bot
cd tracking-qa-bot
npm install
npx playwright install chromium

# Any Shopify store on Dawn (or a Dawn-based theme):
SHOPIFY_URL=https://your-store.myshopify.com SESSIONS=3 HEADLESS=false node synthetic.js shopify-dawn
```

## Sites

Each site is a small module in [`sites/`](sites):

| Adapter | What it covers |
|---|---|
| `shopify-dawn` | **Any** Shopify store with the Dawn theme. Configure it with `SHOPIFY_URL`, no code needed. |
| `analyticsmaniac` | A custom Next.js shop, kept as a worked example of a hand-written adapter. |
| `_template.js` | Starting point for your own site. |

The `analyticsmaniac` adapter checks that `add_to_cart` reaches GA4 in every session that adds a product.

**Add your own site:** copy `sites/_template.js` to `sites/my-site.js`, change the URLs and selectors, then run `node synthetic.js my-site`. Run several sites at once with `node synthetic.js site-a,site-b`, or all of them with `node synthetic.js all`.

## Configuration

All settings are environment variables:

| Variable | Default | What it does |
|---|---|---|
| `SESSIONS` | `6` | Sessions per site |
| `HEADLESS` | `true` | `false` to watch the browser locally |
| `FULL_FUNNEL` | `false` | Force every session to the end of the funnel |
| `DRY_RUN_PURCHASE` | `false` | Fill the checkout but don't place the order |
| `ACCEPT_CONSENT` | `0.8` | Share of sessions that accept the cookie banner |
| `MOBILE_SHARE` | `0.4` | Share of sessions on a mobile device |
| `UTM_SOURCE` | `synthetic` | `utm_source` added to every landing URL |
| `LOCALE` / `TIMEZONE` | `es-ES` / `Europe/Madrid` | Browser locale and time zone |
| `SHOPIFY_URL` | – | Store URL for the `shopify-dawn` adapter |
| `SHOPIFY_PASSWORD` | – | Storefront password, if the store is locked |
| `SHOPIFY_PURCHASE` | `false` | Also attempt the payment step (see below) |
| `TEST_CARD` | `4242424242424242` | Shopify Payments test card; use `1` for Bogus Gateway |

**About Shopify payments:** Shopify's checkout often blocks payment from automated browsers, so by default Shopify sessions stop after contact and shipping info (`add_shipping_info` fires). With `SHOPIFY_PURCHASE=true` the bot also tries to pay, which needs test payments enabled (Bogus Gateway or Shopify Payments in test mode).

## Run it every week with GitHub Actions

The included workflow ([`.github/workflows/synthetic.yml`](.github/workflows/synthetic.yml)) runs every Monday and can be launched by hand from the **Actions** tab (choose sites, sessions and full funnel).

1. Fork or copy this repo.
2. In **Settings → Secrets and variables → Actions**, add the variable `SHOPIFY_URL` and, if needed, the secret `SHOPIFY_PASSWORD`.
3. Failed sessions upload a full-page screenshot as a workflow artifact.

## Keep synthetic traffic out of your reports

Every session is tagged, so you can filter it in or out:

- `utm_source = synthetic` (configurable with `UTM_SOURCE`)
- Customer emails always end in `@example.com`, a reserved domain that never receives mail

In GA4, build a comparison or an exploration filter on *Session source = synthetic*, or exclude it from your reporting views. In BigQuery, filter on `collected_traffic_source.manual_source`.

## Use it responsibly

Run it **only on sites you own or are allowed to test**, ideally demo or staging environments. Don't use it to inflate metrics, generate fake orders on live stores, or load-test sites that aren't yours.

## License

[MIT](LICENSE) © Pablo Urueña · More measurement tools and articles (in Spanish) at [analyticsmaniac.com](https://analyticsmaniac.com).
