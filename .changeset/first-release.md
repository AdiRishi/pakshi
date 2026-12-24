---
"create-pakshi": minor
"@pakshi/access": minor
"@pakshi/access-runtime": minor
"@pakshi/access-service": minor
"@pakshi/auth": minor
"@pakshi/auth-runtime": minor
"@pakshi/cli": minor
"@pakshi/commerce": minor
"@pakshi/commerce-runtime": minor
"@pakshi/content": minor
"@pakshi/content-runtime": minor
"@pakshi/customer-service": minor
"@pakshi/customers": minor
"@pakshi/customers-runtime": minor
"@pakshi/data-runtime": minor
"@pakshi/email": minor
"@pakshi/email-runtime": minor
"@pakshi/email-service": minor
"@pakshi/forms": minor
"@pakshi/forms-runtime": minor
"@pakshi/media": minor
"@pakshi/media-runtime": minor
"@pakshi/media-service": minor
"pakshi": minor
"@pakshi/mips": minor
"@pakshi/mips-runtime": minor
"@pakshi/order-service": minor
"@pakshi/orders": minor
"@pakshi/orders-runtime": minor
"@pakshi/payment-service": minor
"@pakshi/payments": minor
"@pakshi/payments-runtime": minor
"@pakshi/razorpay": minor
"@pakshi/razorpay-runtime": minor
"@pakshi/runtime": minor
"@pakshi/staff": minor
"@pakshi/stripe": minor
"@pakshi/stripe-runtime": minor
"@pakshi/subscription-service": minor
"@pakshi/subscriptions": minor
"@pakshi/subscriptions-runtime": minor
---

The first release of Pakshi, a TypeScript framework for sites on Cloudflare Workers.

A site is a TanStack Start application. Its own code reads and writes the site's records through one typed SDK, and staff work in Studio. Add what the site needs:

- Entries that staff edit, translate, preview, schedule and publish
- A library for photos, documents and recordings, which can be public or only for some visitors
- Forms that staff can change, with an inbox, attachments, email and signed webhooks
- Accounts for visitors, with an optional second step at sign-in
- Jobs, events, and workflows that can wait for days
- A shop with stock, categories, price lists, discounts, gift cards, tax, delivery, returns and refunds, and prepaid passes
- Files for the bookkeeper, and every list as a CSV file
- Modules of your own, with the same tools as the built-in ones

`create-pakshi` makes a new site. `pakshi` runs it on your computer and deploys it to your own Cloudflare account. It also rolls a site back, backs it up, brings a lost one back, and gets its source. Pakshi Cloud hosts sites for people without a Cloudflare account, and you install it in an account of yours.

This version can't take real payments. The modules for Stripe, Razorpay and mIPS accept test keys only. The roadmap lists what else is left.
