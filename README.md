# tracking-qa-bot

Simula visitas de usuarios en mis webs de pruebas para tener datos en GA4 / sGTM sin hacer compras a mano:

- **analyticsmaniac.com**: home/blog → tienda (PLP) → ficha → añadir al carrito → carrito → checkout → pedido.
- **analyticsfreak.myshopify.com**: colección → producto → carrito → checkout → compra de prueba (Bogus Gateway / modo test).

Todo el tráfico va con `utm_source=synthetic` y emails `@example.com` para poder filtrarlo.

## Ejecución
- Automática: cada lunes a las 9:00 (Madrid) con GitHub Actions.
- Manual: pestaña **Actions → Tráfico sintético → Run workflow** (eliges nº de sesiones y web).
- Local: `npm install && npx playwright install chromium && HEADLESS=false node synthetic.js maniac`

## Configuración
- Secret `SHOPIFY_PASSWORD`: contraseña de la tienda (Settings → Secrets and variables → Actions).
- En Shopify hay que tener activados los pagos de prueba para que se complete el `purchase`.
- Variables: `SESSIONS`, `DRY_RUN_PURCHASE=true` (llega al checkout sin comprar).
