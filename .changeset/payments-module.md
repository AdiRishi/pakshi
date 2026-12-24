---
"@pakshi/payments": minor
"@pakshi/payments-runtime": minor
"@pakshi/payment-service": minor
"@pakshi/order-service": minor
"@pakshi/subscription-service": minor
"@pakshi/customer-service": minor
"@pakshi/access-service": minor
"@pakshi/stripe": minor
"@pakshi/stripe-runtime": minor
"@pakshi/razorpay": minor
"@pakshi/razorpay-runtime": minor
"@pakshi/mips": minor
"@pakshi/mips-runtime": minor
"@pakshi/commerce": minor
"@pakshi/commerce-runtime": minor
"@pakshi/orders-runtime": minor
"@pakshi/access-runtime": minor
"@pakshi/customers-runtime": minor
"@pakshi/subscriptions-runtime": minor
"@pakshi/runtime": minor
"@pakshi/staff": minor
"@pakshi/cli": minor
---

Payments is now an ordinary module. Stripe, Razorpay and mIPS are modules too. Add one, and name it in `checkout({ providers: ["stripe"] })`. Its keys are settings on the host, such as `PAKSHI_STRIPE_SECRET_KEY`. Anyone can publish a provider with `PaymentProvider` from `@pakshi/payment-service`. Local sites and previews use a test merchant. Publishing a production site that sells is still refused. A release stops if it would disconnect an account with a payment, refund or dispute that is not settled. If the provider has not answered for a day, staff can settle it by hand in Studio.

Call `site.commerce.prepare({ cartId })` in place of `site.checkout.prepare`. Pass the quote itself to `site.checkout.confirm`, `cancel` and `recover`. If you only kept its ID, use `site.commerce.quote(id)`.

A release can now change offers and tax rates. Staff apps call `staff.payments("refund", input)`, and a payment's `delivery` replaces `fulfilled`. When a paid sale cannot be completed for about six hours, Studio shows it on the payment and its order, where staff can try again. If the sale needs a module that the site has switched off, Studio names it.

A module's webhooks now work on Pakshi Cloud. `Environment.publicUrl` is the address where they are.
