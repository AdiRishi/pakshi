# Stripe

Takes payments through Stripe's own page, saves the card, and charges it later without the buyer.

This provider has run against Stripe's test mode. `pnpm --filter @repo/stripe test:real` runs the whole life of a payment there in about 15 seconds. It needs a test key in `~/.config/pakshi-test/stripe.env`. No live payment has been made.

## What it needs

`settings` in [src/settings.ts](src/settings.ts) names each value that the owner gives, and says where to find it.

`webhooks.connect` makes the webhook endpoint, or updates the one from before, and returns it with its signing secret. The payments module calls it each time a release goes live and when the main address changes, and keeps the answer in its database. `webhooks.disconnect` deletes the endpoint, before `pakshi destroy` deletes the site. If the owner sets `STRIPE_WEBHOOK_SECRET`, Pakshi leaves the endpoint alone. Stripe shows a secret only once, so if the old one is lost, `connect` makes a new endpoint and removes the old one. `noticeEvents` lists the events for somebody who makes the endpoint by hand. An endpoint made by hand must use the API version in [src/api.ts](src/api.ts).

## What to know

- **Time to pay.** Stripe's page stays open for 30 minutes to 24 hours. Stripe refuses an `expiresAt` outside that.
- **Finding a checkout.** Stripe can't search for our name at once. `look` reads the sessions of the 24 hours before `expiresAt`, 100 in each request. A shop with thousands of checkouts a day needs more requests for each look.
- **Agreements.** With one, Stripe's page offers cards only, which includes Apple Pay and Google Pay.
- **Indian cards.** They need a mandate for later charges, and Stripe's page can't ask for one. So `renewals.most` is 0 for INR, and the buyer pays each renewal.
- **Discounts.** Stripe has no line below zero. A basket with one becomes a single line with the names of the first three things and the right total.
- **Small amounts.** `least` comes from Stripe's list for a bank account in the same currency. For other currencies Stripe converts first and can still refuse.
- **Decimals.** Pakshi counts in the smallest unit that a currency has. Stripe counts ISK and UGX in hundredths, though neither has a smaller coin. [src/currencies.ts](src/currencies.ts) follows Stripe's page.

## What to check first with live keys

1. Make one small card payment and refund it. Check that the notice arrives, that the page has the right language, and that the bank statement names the shop.
2. Let a plan renew without the buyer. Do it again with a card that wants approval, up to the link in the email.
3. Deploy with a restricted key. Is the payout of the next day in the bookkeeper's file, with its fee? Does it make the webhook endpoint, and does the next deployment keep the secret?
4. Use test keys first and then live keys on one database. The test payments must stay marked as tests, and nothing may be charged for them.
5. Charge a price in a currency with three decimals that doesn't end in 0, such as 1.234 KWD. Stripe may refuse it. The page about currencies that we read on 25 December 2026 doesn't say.
6. Put back a real backup of a site with a subscription, and let the renewal fall due. The buyer must be charged once.
7. Deploy, and roll back, while a buyer is on the provider's page. The payment must arrive all the same.
