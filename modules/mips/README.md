# mIPS

Takes one-time payments in Mauritius, in mIPS's payment zone inside Pakshi's page.

**This was never tried with a real account.** mIPS shows its documentation only to merchants, and [docs.mips.mu](https://docs.mips.mu/) has no public pages. The code follows these sources, and its tests use a pretend server that behaves as they say:

- [nadimattari/mips](https://github.com/nadimattari/mips), an unofficial client that quotes the documentation for the payment zone and the notices.
- Adi's [Offload](https://github.com/AdiRishi/offload-cms/tree/6ca7ea9e73c116aa5f36748364b6b3996b042163/packages/payments/src/mips), for looking at an order and cancelling it.
- [mIPS's plugin for WooCommerce](https://wordpress.org/plugins/mips-payment-gateway-for-woocommerce/).

## What it needs

`settings` in [src/settings.ts](src/settings.ts) names each value. mIPS sends them when it opens an account. mIPS also asks for the address that its notices (IMN) go to, and it sends one only when somebody has paid.

## What Pakshi's page must do

The entrance is `{ kind: "frame", url }`. mIPS's HTML also has a script that sends the buyer to `returnUrl` after the payment. Pakshi doesn't run it, so its page has to look at the checkout from time to time while the frame is open.

## What to know

- **Notices.** They are encrypted, and only mIPS can open them. `readNotice` asks mIPS, so it can be `ProviderUnclear`. Keep the message then and read it again later. Anybody can send such a message, so Pakshi reads only 60 a minute from one network.
- **Renewals.** The buyer pays each one through a link. mIPS's documentation has fields for a membership and for charging on demand, but nobody has tried them.
- **Refunds.** Staff make them in mIPS's back office, and mIPS doesn't tell anybody. The plugin for WooCommerce sends `refund_order` for the tax invoice. It isn't known whether that returns money too.
- **Closing.** `close` asks mIPS to cancel the order and then looks. If the order is still open, the answer is `abandoned` for four more days.
- **Order names.** An order's name is the checkout's UUID to the base 36, because mIPS allows 25 letters and digits.

## What to check first with an account

1. Does `cancel_order` work, and can nobody pay afterwards?
2. Open the same checkout twice. Does mIPS refuse the second zone, and does `order_link` lead to the same page?
3. What does mIPS answer about an order that it doesn't have? The code expects an empty list, or a text with "not found".
4. Is `last_transaction_date` in Mauritian time?
5. Does the frame work without mIPS's script?
6. Does a wrong password give 401, or a text about authentication?
7. Does `refund_order` send money back?
8. Can somebody pay an order days later through its link?
9. Does mIPS send a notice again if Pakshi answers with an error?
10. Is the amount in an answer `19.99` or `1999`?
11. Put back a real backup of a site with a subscription, and let the renewal fall due. The buyer must be charged once.
12. Deploy, and roll back, while a buyer is on the provider's page. The payment must arrive all the same.
