# Razorpay

Takes payments in Razorpay's form, which opens over Pakshi's page, and charges a UPI or card mandate later.

**This was never tried with a real account.** It follows Razorpay's documentation of 25 December 2026, and its tests use a pretend server that behaves as documented.

## What it needs

`settings` in [src/settings.ts](src/settings.ts) names each value and says where to find it.

Somebody has to add the webhook in Razorpay's Dashboard, under Account & Settings, then Webhooks. Turn on the events in `noticeEvents` in [src/notices.ts](src/notices.ts). Razorpay has an API for this only for partners' accounts.

Recurring payments and international payments are off until Razorpay's support turns them on.

## What Pakshi's page must do

The entrance is `{ kind: "script", script: "razorpay", options }`. The page loads `https://checkout.razorpay.com/v1/checkout.js`, and adds two options that only it knows: `name`, the shop's name, which Razorpay requires, and `handler`, which goes to the checkout's `returnUrl`.

## What to know

- **Late money.** Razorpay can't close an order, and a bank can answer days later. `close` says `abandoned` for five more days. A payment that arrives in that time is captured.
- **Later charges.** A charge is an order and a payment with the mandate. Razorpay warns the buyer at least a day ahead and then takes the money: after 25 hours for UPI and about 36 hours for a card. Until then it is `processing`. Ask for a renewal `takesHours` before it is due.
- **Above ₹15,000** the bank wants the buyer each time. `charge` answers `needs_buyer` without asking the bank.
- **The mandate** ends after ten years, and its most is `Agreement.most`, or the first payment if that is higher. Its frequency is `as_presented`, because with `monthly` a bank refuses two debits in one calendar month, such as a renewal that is asked for early. UPI allows at most ₹25,000 for such a mandate.
- **Saving a card for nothing** isn't possible. The first payment is at least ₹1, so an amount of zero is refused.
- **Personal data.** A later charge must name the buyer's phone number. Pakshi doesn't store it. The provider reads it from the first payment each time.

## What to check first with an account

1. Open a checkout with an agreement. Does the form offer both cards and UPI? The order names no `method`, which the page about cards allows and the page about UPI doesn't. If UPI is missing, the order needs `method: "upi"`.
2. Open the same checkout twice. Is there one order? One page says `unique_receipt: true` returns the first order, and another says that Razorpay refuses the second. The code accepts both.
3. Pay with UPI and look at the token. `recurring` must be `true` and the status `confirmed`.
4. Charge the mandate. Does the bank's warning arrive, and does the notice about the payment carry `notes.pakshi_charge`?
5. Let a debit fail, and cancel a mandate in the UPI app. Compare the reasons with the lists in [src/mandates.ts](src/mandates.ts).
6. Read a payment's refunds after a lost dispute. The code expects that Razorpay may list it as a refund too, and counts it once.
7. Send a wrong key. The answer should be 401, and the code relies on that status.
8. Does `POST /orders` accept `unique_receipt`? Only the page about errors names it, and the reference for orders doesn't.
9. Ask for two charges of one order at the same moment. The code relies on Razorpay to refuse the second.
10. Cancel a mandate after the bank has warned the buyer. Does the debit fail? If it doesn't, the money arrives and Pakshi gives it back.
11. Does the form work under Pakshi's content policy, which allows styles only with a nonce?
12. Which status, `code` and `reason` come for a question that is still in progress, and for a repeated refund? The code takes 409 for the first, and looks for the refund after a refusal.
13. Refund when the balance is too low.
14. Put back a real backup of a site with a subscription, and let the renewal fall due. The buyer must be charged once.
15. Deploy, and roll back, while a buyer is on the provider's page. The payment must arrive all the same.
