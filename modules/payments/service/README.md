# One-off payments in test accounts

These Runtime adapters have passed local tests with controlled HTTP. The [provider sandbox and launch checks](../../../docs/contributing/verification.mdx#before-accepting-live-payments) remain open.

## Caller responsibilities

- Save the original `PaymentRequest`, provider, merchant, and endpoint before one caller claims `start`. Use a lowercase checkout UUID, integer minor units, an uppercase currency, and epoch milliseconds for `createdAt`.
- Keep the original account configuration for unfinished purchases. Stripe and Razorpay take an explicit `capabilities` list of confirmed `{ currency, presentation }` pairs. The adapters do not discover account permissions.
- After a lost reply, call `find(request)`. If it returns null, repeat `start` with the original request. With a known session ID, use `read(request, sessionId)`.
- `rejected` means the provider refused and created nothing. A thrown error means the outcome is unknown. Keep that attempt pending.
- Set `expiresAt` before you start. Call `expire(request, sessionId)` to stop taking payment. A `paid` result means the buyer was first. A `pending` result means a charge is in flight.
- Send only an open session's `action` to the authorised buyer. Keep actions out of logs and shared caches.
- Register separate host-owned webhook URLs per environment and merchant. Pass the original body text and headers to `verify`. A notice identifies a session to read, or a payment whose refunds and disputes to read with `reversals`. Compare it with the saved references. Settle once per purchase after a verified `paid` result. Browser callbacks cannot confirm payment.

## Stripe

`@pakshi/provider-stripe` exports `stripeProvider`. Supply `merchant` as the account ID, a test `secretKey`, the endpoint's `webhookSecret`, and `capabilities`. [Embedded Checkout](https://docs.stripe.com/api/checkout/sessions/create) requires a test `publishableKey`. Hosted Checkout uses `checkout.stripe.com`.

A repeated start replays the original request with the checkout ID as the [Stripe idempotency key](https://docs.stripe.com/api/idempotent_requests), then reads current state. Replay stops eight seconds before 24 hours. Stripe cannot search by client reference, so `find` reads the sessions created in the checkout's own time window. `expiresAt` must leave Stripe [at least 30 minutes](https://docs.stripe.com/api/checkout/sessions/create).

Subscribe the test account's [snapshot webhook](https://docs.stripe.com/webhooks) to `checkout.session.completed`, `checkout.session.expired`, `checkout.session.async_payment_succeeded`, `checkout.session.async_payment_failed`, `refund.created`, `refund.updated`, `refund.failed`, `charge.dispute.created`, `charge.dispute.updated` and `charge.dispute.closed`. Verify `Stripe-Signature` on arrival. Return a prompt 2xx after durable acceptance.

## Razorpay

`@pakshi/provider-razorpay` exports `razorpayProvider`. Supply the webhook's `acc_` account ID as `merchant`, `keyId` starting with `rzp_test_`, `keySecret`, `webhookSecret`, and `capabilities`. Use automatic capture.

Embedded [Orders](https://razorpay.com/docs/api/orders/fetch-all) use the checkout ID as `receipt`. Hosted [Standard Payment Links](https://razorpay.com/docs/api/payments/payment-links/fetch-all-standard) use it as `reference_id`. Both allow 40 characters and must be unique. `find` requires one exact match under the saved credentials. Preserve the `pakshi_merchant` note.

A declined card leaves an Order in the `attempted` state. The buyer can try again on the same Order until a payment is authorised. Payment Links close through `expire`. Razorpay cannot close an Order, so `expire` only reports that none of its payments is in flight.

Subscribe the merchant's [test webhook](https://razorpay.com/docs/webhooks/validate-test) to `order.paid` or the applicable `payment_link.paid`, `payment_link.cancelled`, and `payment_link.expired` events. Add the `refund.*` and `payment.dispute.*` events. Verify `X-Razorpay-Signature`. Payment-only events require an order lookup. Return [2xx within five seconds](https://razorpay.com/docs/webhooks/best-practices) after durable acceptance.

## mIPS

`@pakshi/provider-mips` exports `mipsProvider`. Use only merchant-issued sandbox credentials. The adapter requires `mode: "sandbox"` and cannot detect account mode independently.

- Set `apiOrigin` and `paymentOrigin` to the sandbox's exact HTTPS origins under `mips.mu`, without paths or trailing slashes.
- Supply `merchant`, `entityId`, `operatorId`, `operatorPassword`, `username`, `password`, `salt`, and `cipherKey`. Set `currencies` to the approved subset of MUR, EUR, ZAR, GBP, and USD. The minimum is one major unit.
- Confirm whether `get_order_all_data` returns `orderAmountUnit` in `"major"` or `"minor"` units. The 25-character base-36 order reference preserves the UUID and identifies the payment.
- Embed only the returned iframe URL. `find` queries the order without creating another zone. mIPS cannot close an order, so `expire` only reports that it is unpaid. Enable `useOrderLink` only after confirming that `order_link` resumes the original iframe. Otherwise a waiting order stays pending.
- Rate-limit the Instant Merchant Notification endpoint. The adapter accepts up to 16 KiB of form or JSON data and asks mIPS to decrypt `crypted_callback`. The notification has no independent sender signature and can replay. Recheck the order. Return plain `success` after durable settlement, `fail` on refusal, and a retryable HTTP error on temporary failure.

The [mIPS API portal](https://docs.mips.mu/) exposed no public project during review. The fixtures follow the pinned [Offload adapter](https://github.com/AdiRishi/offload-cms/tree/6ca7ea9e73c116aa5f36748364b6b3996b042163/packages/payments/src/mips) and [test server](https://github.com/AdiRishi/offload-cms/blob/6ca7ea9e73c116aa5f36748364b6b3996b042163/e2e/stubs/mips.ts). The [mIPS WooCommerce plugin](https://wordpress.org/plugins/mips-payment-gateway-for-woocommerce/) corroborates the payment zone fields. Verify the endpoints, amount unit, payment script, iframe, and notification responses in the merchant's sandbox.

## Refunds

Set `enableRefunds` only for a confirmed [Stripe](https://docs.stripe.com/api/refunds/create) or [Razorpay](https://razorpay.com/docs/api/refunds/create-normal) account. The mIPS adapter omits refunds. Save the paid session, amount, separate refund UUID, and creation time. Reuse the same `RefundRequest` after a lost reply. Read later changes with `reversals`. It lists the refunds that started in the provider's dashboard too.

## Local checks

Run these checks at the workspace root.

```sh
pnpm exec turbo run typecheck test --cache=local:w \
  --filter=@pakshi/payment-service --filter=@pakshi/provider-stripe \
  --filter=@pakshi/provider-razorpay --filter=@pakshi/provider-mips
```

The package checks install compiled exports in a clean consumer. Worker tests cover recovery, mismatched terms, notifications, settlement without a browser, and supported refunds. Repeat the [adapter scenarios](../../../docs/capabilities/payments.mdx#test-every-adapter) in each provider's test environment.
