---
"@pakshi/payment-service": minor
"@pakshi/payments-runtime": minor
"@pakshi/stripe-runtime": minor
"@pakshi/razorpay-runtime": minor
"@pakshi/mips-runtime": minor
---

Payments now accepts every genuine webhook message, including those about payments that didn't come from Pakshi. It answers first and asks the provider afterwards, so a slow or unreachable provider no longer turns a message into a failure. A refund that the provider reports before Pakshi knows about the payment is no longer lost.

After an embedded Razorpay checkout or a mIPS checkout expires, Payments looks for a late payment for four more days, in case the notice of it got lost.

For authors of provider modules: `verify` returns `"forged"` or `"unrelated"` instead of `null` and must not send requests. `acknowledgement` replaces `acknowledge`. `decrypt` reads messages that only the provider can open, and an expired session can carry `lateUntil`.
