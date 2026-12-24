# Write a payment provider

A provider is a module that returns an adapter. Payments finds it by its module's name, so you can publish one without changing Pakshi.

```ts
export default defineModule({
  name: "acme-pay",
  options: Schema.Struct({ currencies: Schema.NonEmptyArray(Schema.String) }),
  runtimeOnlySettings: true,
  provides: [PaymentProvider("acme-pay")],
  layer: ({ currencies }) =>
    Layer.effect(
      PaymentProvider("acme-pay"),
      Effect.gen(function* () {
        const secrets = yield* Secrets;
        return {
          connect: connectAccounts(
            secrets,
            Effect.fnUntraced(function* (get) {
              const merchant = yield* get("MERCHANT", Schema.NonEmptyString, "your Acme Pay ID");
              const key = yield* get("KEY", Schema.NonEmptyString, "your Acme Pay key");
              return acmeProvider({ merchant, key, currencies });
            }),
          ),
        };
      }),
    ),
  make: () => Effect.succeed({}),
});
```

- Set the adapter's `provider` to the module's name. Payments saves it with each checkout.
- `secrets.get("KEY")` in the module `acme-pay` reads `PAKSHI_ACMEPAY_KEY`. The name of a setting leaves out the module's hyphens.
- `runtimeOnlySettings` keeps the ID and the keys together on the Runtime, where nobody can read them back.
- Read keys inside `connect`. Payments only runs it in a live environment, and uses its test merchant otherwise.
- `connectAccounts` reads your settings once for the account that takes new payments. If the operator has set `OLD_MERCHANT`, it reads them again with `OLD_` in front.
- `check` proves that the keys work and belong to `merchant`. Payments calls it before a release that brings new settings goes live. If your provider can't say whose keys they are, use the checkout that `check` gets. These keys must be able to read it if this account took it, and must not if another one did. It is null if there is nothing to compare.
- Payments answers `/webhooks/payments/<name>` for both accounts and passes the unmodified body and headers to `verify`. Set `acknowledgement` if the provider reads the answer.
- An embedded form that Pakshi doesn't know returns the action `{ kind: "embedded", provider: "other", module, values }`. Your site package reads `values` in the browser. No real provider has used this action yet, so expect it to change.

The site adds the module and names it in `checkout({ providers: ["acme-pay"] })`. A misspelt name stops the release.

The Stripe module has run against [Stripe's test mode](../../../docs/contributing/verification.mdx#stripe-in-test-mode). The Razorpay and mIPS modules have only passed local tests with controlled HTTP. Their sandbox checks and the [launch checks](../../../docs/contributing/verification.mdx#before-accepting-live-payments) remain open.

## Price sales in your own module

A module that prices sales and holds the goods in them, such as Commerce, provides `QuoteSource("<its name>")`. This one sells each theatre seat once. The [complete module](../runtime/tests/tickets.ts) runs in the Payments tests.

```ts
// In the migration: the database allows one held or paid quote for each seat.
`CREATE UNIQUE INDEX tickets_taken ON tickets_quotes (seat) WHERE state IN ('held', 'paid')`;

// In the source, where `mine` selects the quote by its ID and its buyer:
accept: Effect.fnUntraced(function* (claim, open) {
  const held = sql`EXISTS (SELECT 1 FROM tickets_quotes
    WHERE id = ${claim.quoteId} AND buyer = ${claim.buyer} AND state = 'held')`;
  yield* batch([
    db.run(sql`UPDATE OR IGNORE ${quotes} SET state = 'held'
      WHERE ${mine(claim)} AND state = 'open'`),
    ...open(held),
  ]);
  const quote = yield* find(claim);
  if (!quote) return { status: "missing" };
  if (quote.state === "open") return { status: "unavailable" };
  return { status: quote.state === "held" ? "accepted" : "expired" };
}),
settle: Effect.fnUntraced(function* (payment, { reclaim }) {
  const from = reclaim ? sql`state IN ('held', 'released')` : sql`state = 'held'`;
  yield* run(db.run(sql`UPDATE OR IGNORE ${quotes} SET state = 'paid'
    WHERE ${mine(payment)} AND ${from}`));
  const quote = yield* find(payment);
  return quote?.state === "paid" ? quote.terms : null;
}),
release: (key, closed) =>
  Effect.succeed([
    db.update(quotes).set({ state: "released" })
      .where(and(mine(key), eq(quotes.state, "held"), closed)),
  ]),
forget: (key, deleted) => [
  db.delete(quotes).where(and(mine(key), eq(quotes.state, "released"), deleted)),
],
```

- `accept` commits the hold and the statements from `open` in one batch. Those statements save the checkout if `held` is true, so write `held` against your own tables.
- `settle` runs after the buyer has paid. With `reclaim`, the hold may have ended and someone else may have taken the goods. **Check that they are still free**, or you sell them twice. Return null if they are gone. The sale then waits for staff to refund it, or for the goods to come back.
- Without `reclaim`, `settle` only confirms a hold that is still there. Payments asks this before it reverses a sale.
- `release` returns statements that Payments commits as it closes the checkout. Add `closed` to each condition. It is false if the buyer paid first.
- `forget` returns statements that Payments commits as it deletes a checkout that nobody paid, 30 days later. Keep the quote until then, because a late payment can still settle it.
- Each quote has the buyer's `contact`. Ask for it, or call `accountContact(user)` for a signed-in visitor. A sale of goods needs a name without spaces around it and a valid address. Otherwise `confirm` returns `incomplete` before anyone pays.
- `buyer` is `user:<id>` or `guest:<id>`. Compare it in every method, so a buyer can only use their own quote.
- For a signed-in buyer, save the ID from `Customers.resolve` with the quote and return it as `customerId` from `review`. Set the quote's `recipientId` to the same ID if the site has Access, and to null otherwise. Payments compares both with whoever confirms, and answers `changed` if they differ.
- `settle`, `refundGift` and `restock` can run again for the same sale.

Your site package returns a `QuoteReference` from its own call. The site passes that to `site.checkout.confirm`.

## What Payments does with an adapter

- It saves the `PaymentRequest`, the provider and the merchant before one caller claims `start`. The request has a lowercase checkout UUID, integer minor units, an uppercase currency, and epoch milliseconds in `createdAt`.
- It checks `capabilities` before it saves a checkout. The adapters don't discover account permissions, so the site declares the currencies and presentations that the account allows.
- After a lost reply, it calls `find(request)`. If that returns null, it repeats `start` with the original request. With a known session ID, it calls `read(request, sessionId)`.
- `rejected` means the provider refused and created nothing. A thrown error means the outcome is unknown, and the attempt stays pending.
- It sets `expiresAt` before it starts, and calls `expire(request, sessionId)` to stop taking payment. A `paid` result means the buyer was first. A `pending` result means a charge is in flight.
- If the merchant can't close a session, `expire` returns `expired` with `lateUntil`. Payments looks for a late payment until then.
- `verify` checks the signature and sends no requests, because the provider waits for the answer. Payments answers `forged` with a 400 and everything it takes with a 200.
- A notice from `verify` says what to read, never what happened. It names a session, or a payment whose refunds and disputes to read with `reversals`. Payments reads it in a job. Return `unrelated` for a genuine message with nothing to read, such as an event of another account.
- If only the provider can read its messages, return `{ encrypted }` from `verify` and add `decrypt`, which runs in the job. Anyone can send such a message, so Payments limits them by sender and doesn't repeat a `decrypt` that fails.

## Stripe

Add `stripe({ currencies })` from `@pakshi/stripe`. Set `PAKSHI_STRIPE_MERCHANT` to the account ID, `PAKSHI_STRIPE_SECRET_KEY` to a test key and `PAKSHI_STRIPE_WEBHOOK_SECRET` to the endpoint's signing secret. [Embedded Checkout](https://docs.stripe.com/api/checkout/sessions/create) also needs a test `PAKSHI_STRIPE_PUBLISHABLE_KEY`. Hosted Checkout uses `checkout.stripe.com`.

A repeated start replays the original request with the checkout ID as the [Stripe idempotency key](https://docs.stripe.com/api/idempotent_requests), then reads current state. Replay stops eight seconds before 24 hours. Stripe cannot search by client reference, so `find` reads the sessions created in the checkout's own time window. `expiresAt` must leave Stripe [at least 30 minutes](https://docs.stripe.com/api/checkout/sessions/create).

Subscribe the test account's [snapshot webhook](https://docs.stripe.com/webhooks) to `checkout.session.completed`, `checkout.session.expired`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, `refund.created`, `refund.updated`, `refund.failed`, `charge.dispute.created`, `charge.dispute.updated` and `charge.dispute.closed`.

## Razorpay

Add `razorpay({ currencies })` from `@pakshi/razorpay`. Set `PAKSHI_RAZORPAY_MERCHANT` to the webhook's `acc_` account ID, `PAKSHI_RAZORPAY_KEY_ID` to a key that starts with `rzp_test_`, `PAKSHI_RAZORPAY_KEY_SECRET` and `PAKSHI_RAZORPAY_WEBHOOK_SECRET`. Use automatic capture.

Embedded [Orders](https://razorpay.com/docs/api/orders/fetch-all) use the checkout ID as `receipt`. Hosted [Standard Payment Links](https://razorpay.com/docs/api/payments/payment-links/fetch-all-standard) use it as `reference_id`. Both allow 40 characters and must be unique. `find` requires one exact match under the saved credentials. Preserve the `pakshi_merchant` note.

A declined card leaves an Order in the `attempted` state. The buyer can try again on the same Order until a payment is authorised. Payment Links close through `expire`. Razorpay cannot close an Order, so `expire` only reports that none of its payments is in flight, and Payments looks for a late payment for four more days.

Subscribe the merchant's [test webhook](https://razorpay.com/docs/webhooks/validate-test) to `order.paid` or the applicable `payment_link.paid`, `payment_link.cancelled`, and `payment_link.expired` events. Add the `refund.*` and `payment.dispute.*` events. Razorpay expects a [2xx within five seconds](https://razorpay.com/docs/webhooks/best-practices).

## mIPS

Add `mips({ currencies, orderAmountUnit })` from `@pakshi/mips`. Use only merchant-issued sandbox credentials, because the adapter cannot detect the account's mode.

- Set `PAKSHI_MIPS_API_ORIGIN` and `PAKSHI_MIPS_PAYMENT_ORIGIN` to the sandbox's exact HTTPS origins under `mips.mu`, without paths or trailing slashes.
- Set `MERCHANT`, `ENTITY_ID`, `OPERATOR_ID`, `OPERATOR_PASSWORD`, `USERNAME`, `PASSWORD`, `SALT`, and `CIPHER_KEY`, each after `PAKSHI_MIPS_`. Set `currencies` to the approved subset of MUR, EUR, ZAR, GBP, and USD. The minimum is one major unit.
- Confirm whether `get_order_all_data` returns `orderAmountUnit` in `"major"` or `"minor"` units. The 25-character base-36 order reference preserves the UUID and identifies the payment.
- Embed only the returned iframe URL. `find` queries the order without creating another zone. mIPS cannot close an order, so `expire` only reports that it is unpaid, and Payments looks for a late payment for four more days. Enable `useOrderLink` only after confirming that `order_link` resumes the original iframe. Otherwise a waiting order stays pending.
- The adapter accepts up to 16 KiB of form or JSON data, and Payments answers plain `success`. A job then asks mIPS to decrypt `crypted_callback` and reads the order. The notification has no independent sender signature and can replay.

The [mIPS API portal](https://docs.mips.mu/) exposed no public project during review. The fixtures follow the pinned [Offload adapter](https://github.com/AdiRishi/offload-cms/tree/6ca7ea9e73c116aa5f36748364b6b3996b042163/packages/payments/src/mips) and [test server](https://github.com/AdiRishi/offload-cms/blob/6ca7ea9e73c116aa5f36748364b6b3996b042163/e2e/stubs/mips.ts). The [mIPS WooCommerce plugin](https://wordpress.org/plugins/mips-payment-gateway-for-woocommerce/) corroborates the payment zone fields. Verify the endpoints, amount unit, payment script, iframe, and notification responses in the merchant's sandbox.

## Refunds

Pass `refunds: false` unless refunds are confirmed for the [Stripe](https://docs.stripe.com/api/refunds/create) or [Razorpay](https://razorpay.com/docs/api/refunds/create-normal) account. The mIPS adapter omits refunds. Save the paid session, amount, separate refund UUID, and creation time. Reuse the same `RefundRequest` after a lost reply. Read later changes with `reversals`. It lists the refunds that started in the provider's dashboard too.

## Local checks

Run these checks at the workspace root.

```sh
pnpm exec turbo run typecheck test --cache=local:w \
  --filter=@pakshi/payment-service --filter=@pakshi/stripe-runtime \
  --filter=@pakshi/razorpay-runtime --filter=@pakshi/mips-runtime
```

The package checks install compiled exports in a clean consumer. Worker tests cover recovery, mismatched terms, notifications, settlement without a browser, and supported refunds. Repeat the [adapter scenarios](../../../docs/capabilities/payments.mdx#test-every-adapter) in each provider's test environment.
