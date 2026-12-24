---
"pakshi": minor
"@pakshi/orders": minor
"@pakshi/orders-runtime": minor
"@pakshi/order-service": minor
"@pakshi/payments": minor
"@pakshi/payments-runtime": minor
"@pakshi/payment-service": minor
"@pakshi/commerce": minor
"@pakshi/commerce-runtime": minor
"@pakshi/stripe-runtime": minor
"@pakshi/razorpay-runtime": minor
"@pakshi/auth-runtime": patch
"@pakshi/staff": minor
---

Every order now says who bought it. Pass `contact` with a name, an email address and maybe a phone number to `saveCart` or `checkout.start`. Without it, Pakshi uses the account of a signed-in visitor. If nobody is named for an order of goods, `prepare` asks for `contact`, and `start` returns `incomplete`. Stripe's page and Razorpay's payment link start with the email address.

Orders have a `number` that counts up from 1 on each site. `site.orders.list()` returns the visitor's own orders. Studio shows the number and the customer, and searches by both.

The site's code can handle `order.changed`, for example to email a tracking number. `checkout.paid` now has `contact` and `order`.

Baskets and payments that nobody finished are deleted after 30 days.

A module that prices sales adds `contact` to its quotes. A payment adapter gets `email` with each request.
