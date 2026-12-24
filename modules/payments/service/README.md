# Write a payment provider

A provider is a module that returns an adapter. Payments finds it by its module's name, so you can publish one without changing Pakshi.

```ts
export default defineModule({
  name: "acme-pay",
  options: Schema.Struct({ currencies: Schema.NonEmptyArray(Schema.String) }),
  provides: [PaymentProvider("acme-pay")],
  layer: ({ currencies }) =>
    Layer.effect(
      PaymentProvider("acme-pay"),
      Effect.gen(function* () {
        const secrets = yield* Secrets;
        return {
          connect: Effect.map(
            secrets.get("KEY", Schema.NonEmptyString, "your Acme Pay key"),
            (key) => acmeProvider({ key, currencies }),
          ),
        };
      }),
    ),
  make: () => Effect.succeed({}),
});
```

- Set the adapter's `provider` to the module's name. Payments saves it with each checkout.
- Read keys inside `connect`. Payments only runs it in a live environment, and uses its test merchant otherwise.
- Payments answers `/webhooks/payments/<name>` and passes the unmodified body and headers to `verify`. Return `acknowledge` if the provider expects a particular reply.
- An embedded form that Pakshi doesn't know returns the action `{ kind: "embedded", provider: "other", module, values }`. Your site package reads `values` in the browser. No real provider has used this action yet, so expect it to change.

A module that prices sales, such as Commerce, provides `QuoteSource("<its name>")` in the same way.

The Stripe, Razorpay and mIPS modules have passed local tests with controlled HTTP. The [provider sandbox and launch checks](../../../docs/contributing/verification.mdx#before-accepting-live-payments) remain open.

## What Payments does with an adapter

- It saves the `PaymentRequest`, the provider and the merchant before one caller claims `start`. The request has a lowercase checkout UUID, integer minor units, an uppercase currency, and epoch milliseconds in `createdAt`.
- It checks `capabilities` before it saves a checkout. The adapters don't discover account permissions, so the site declares the currencies and presentations that the account allows.
- After a lost reply, it calls `find(request)`. If that returns null, it repeats `start` with the original request. With a known session ID, it calls `read(request, sessionId)`.
- `rejected` means the provider refused and created nothing. A thrown error means the outcome is unknown, and the attempt stays pending.
- It sets `expiresAt` before it starts, and calls `expire(request, sessionId)` to stop taking payment. A `paid` result means the buyer was first. A `pending` result means a charge is in flight.
- A notice from `verify` says what to read, never what happened. It names a session, or a payment whose refunds and disputes to read with `reversals`.

## Stripe

Add `stripe({ currencies })` from `@pakshi/stripe`. Set `PAKSHI_STRIPE_MERCHANT` to the account ID, `PAKSHI_STRIPE_SECRET_KEY` to a test key and `PAKSHI_STRIPE_WEBHOOK_SECRET` to the endpoint's signing secret. [Embedded Checkout](https://docs.stripe.com/api/checkout/sessions/create) also needs a test `PAKSHI_STRIPE_PUBLISHABLE_KEY`. Hosted Checkout uses `checkout.stripe.com`.

A repeated start replays the original request with the checkout ID as the [Stripe idempotency key](https://docs.stripe.com/api/idempotent_requests), then reads current state. Replay stops eight seconds before 24 hours. Stripe cannot search by client reference, so `find` reads the sessions created in the checkout's own time window. `expiresAt` must leave Stripe [at least 30 minutes](https://docs.stripe.com/api/checkout/sessions/create).

Subscribe the test account's [snapshot webhook](https://docs.stripe.com/webhooks) to `checkout.session.completed`, `checkout.session.expired`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, `refund.created`, `refund.updated`, `refund.failed`, `charge.dispute.created`, `charge.dispute.updated` and `charge.dispute.closed`. Verify `Stripe-Signature` on arrival. Return a prompt 2xx after durable acceptance.

## Razorpay

Add `razorpay({ currencies })` from `@pakshi/razorpay`. Set `PAKSHI_RAZORPAY_MERCHANT` to the webhook's `acc_` account ID, `PAKSHI_RAZORPAY_KEY_ID` to a key that starts with `rzp_test_`, `PAKSHI_RAZORPAY_KEY_SECRET` and `PAKSHI_RAZORPAY_WEBHOOK_SECRET`. Use automatic capture.

Embedded [Orders](https://razorpay.com/docs/api/orders/fetch-all) use the checkout ID as `receipt`. Hosted [Standard Payment Links](https://razorpay.com/docs/api/payments/payment-links/fetch-all-standard) use it as `reference_id`. Both allow 40 characters and must be unique. `find` requires one exact match under the saved credentials. Preserve the `pakshi_merchant` note.

A declined card leaves an Order in the `attempted` state. The buyer can try again on the same Order until a payment is authorised. Payment Links close through `expire`. Razorpay cannot close an Order, so `expire` only reports that none of its payments is in flight.

Subscribe the merchant's [test webhook](https://razorpay.com/docs/webhooks/validate-test) to `order.paid` or the applicable `payment_link.paid`, `payment_link.cancelled`, and `payment_link.expired` events. Add the `refund.*` and `payment.dispute.*` events. Verify `X-Razorpay-Signature`. Payment-only events require an order lookup. Return [2xx within five seconds](https://razorpay.com/docs/webhooks/best-practices) after durable acceptance.

## mIPS

Add `mips({ currencies, orderAmountUnit })` from `@pakshi/mips`. Use only merchant-issued sandbox credentials, because the adapter cannot detect the account's mode.

- Set `PAKSHI_MIPS_API_ORIGIN` and `PAKSHI_MIPS_PAYMENT_ORIGIN` to the sandbox's exact HTTPS origins under `mips.mu`, without paths or trailing slashes.
- Set `MERCHANT`, `ENTITY_ID`, `OPERATOR_ID`, `OPERATOR_PASSWORD`, `USERNAME`, `PASSWORD`, `SALT`, and `CIPHER_KEY`, each after `PAKSHI_MIPS_`. Set `currencies` to the approved subset of MUR, EUR, ZAR, GBP, and USD. The minimum is one major unit.
- Confirm whether `get_order_all_data` returns `orderAmountUnit` in `"major"` or `"minor"` units. The 25-character base-36 order reference preserves the UUID and identifies the payment.
- Embed only the returned iframe URL. `find` queries the order without creating another zone. mIPS cannot close an order, so `expire` only reports that it is unpaid. Enable `useOrderLink` only after confirming that `order_link` resumes the original iframe. Otherwise a waiting order stays pending.
- Rate-limit the Instant Merchant Notification endpoint. The adapter accepts up to 16 KiB of form or JSON data and asks mIPS to decrypt `crypted_callback`. The notification has no independent sender signature and can replay. Payments then reads the order. The adapter answers plain `success` once the payment is saved, and `fail` with a 503 otherwise, so mIPS sends the notice again.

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
