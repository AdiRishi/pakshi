# Host a simulated checkout

Use `@repo/test-payments` only for local runs and simulated previews. It needs no gateway credentials and makes no outbound requests. Give each environment its own private D1 database.

## Connect the Runtime

Choose a stable merchant name for the environment. Supply both public origins from host configuration. Use HTTPS except on loopback. For local development, use different hostnames for the Site and checkout, such as `localhost` and `127.0.0.1`.

```ts
import { makeCheckout, type PaymentWebhook } from "@pakshi/payments-runtime";
import { makeTestPayments } from "@repo/test-payments";
import { Effect } from "effect";

const test = makeTestPayments({
  db,
  merchant: "Weekend Walks",
  origin: "https://staff.example",
  basePath: "/projects/walks/staff/",
  siteOrigin: "https://walks.example",
});
const payments = makeCheckout({
  db,
  provider: test.provider,
  returnOrigin: "https://walks.example/checkout",
  offers,
  tax,
  access,
  orders,
});
const notify = (event: PaymentWebhook) => Effect.runPromise(payments.webhook(event));
```

1. At startup, await `test.initialize()` and `Effect.runPromise(payments.initialize())`. Pass the modules the site enables, as [Payments describes](../../modules/payments/runtime/README.md).
2. Give Payments an absolute `returnOrigin` on `siteOrigin`. Use `presentation: "hosted"`. Set `currencies` to limit the merchant to a subset of the Worker's supported currency codes.
3. Route only `GET` and `POST` on `/projects/walks/staff/test-payments/<token>` to `test.fetch(request, notify)`. Omit `basePath` for `/test-payments/<token>` on a separate host. Preserve the public URL, method, origin header, content type, and body. Forward the response unchanged.
4. On each scheduled run, await `test.drain(notify)`, then `Effect.runPromise(payments.drain())`. The provider completes delayed payments and retries unacknowledged notices. Payments can also read the merchant ledger after the buyer closes the page. It closes sessions that run out of time.

Anyone with the link can confirm or cancel that test payment. Keep it out of logs and shared caches. The checkout route needs no staff credentials. Keep the provider, settings, webhook callback, and refunds private to the host.

The provider signs a notice after committing the buyer's decision. Payments verifies it and reads the saved session. Both buttons return the browser to the same URL. Check the buyer's status through Payments before showing a receipt.

## Rehearse failures

Pass these options in `settings` when constructing the provider. The defaults complete payments, deliver notices, and issue refunds immediately.

| Setting                | Result                                                                                      |
| ---------------------- | ------------------------------------------------------------------------------------------- |
| `loseStartReply: true` | The merchant opens a session but loses the first reply. Retry the same purchase.            |
| `payment: "delayed"`   | Confirmation leaves the payment pending until the provider drains it.                       |
| `payment: "declined"`  | Confirmation fails permanently. Payments reports `expired`, as it does for cancellation.    |
| `webhook: "delayed"`   | The decision takes effect immediately. The provider sends the notice on a later drain.      |
| `refund: "lose-reply"` | The merchant records a refund but loses the first reply. Retry with the original reference. |
| `refund: "failed"`     | The refund fails. A new reference can still refund the available balance.                   |

Run `pnpm exec turbo run typecheck test --filter=@repo/test-payments --cache=local:w` at the workspace root. The Worker tests use local D1 with outbound requests disabled. To rehearse a Runtime restore, keep the merchant ledger intact.
