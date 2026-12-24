# Weekend Walks

This example combines a bilingual calendar, a staff inbox, visitor accounts, private bookings, paid audio walks, and a small shop. Use fictional details when you try it.

Run `pnpm demo` for four upcoming walks in English and French. Follow the printed instructions to request a date and confirm it in Studio. Ctrl+C discards the demo data. To keep your own changes, start with the steps below.

1. Run `pnpm dev --owner owner@example.com`. Open the site and ask for five places. Save the receipt.
2. Open the private invitation file printed by the launcher. Follow its link to create the first Studio account. Find the receipt in **Inbox**.
3. In **Content**, publish a walk with a future start time. The public calendar at `/en/walks` shows it without a rebuild. Add a French translation and open `/fr/walks`.
4. On the site, select **Request a date**. Sign in with a fictional email address. The launcher prints a command to read the simulated sign-in inbox.
5. Choose dates. In Studio, open **Bookings**, select **Confirm a date** and enter one of the dates offered. Return to **My bookings** on the site to see it.

Then try the audio walks and the shop. Payments are simulated. Only `pnpm demo` fills the shop with sample products and adds the recordings. With `pnpm dev` the shop is empty until you add products in Studio, so use the demo to buy the recording in step 1 and for steps 3 to 5. The monthly pass is on sale in both.

1. Open `/en/audio/harbour-loop` and play the first stop without signing in. Add the walk to your basket and choose **Review order**. Sign in when the site asks. After you pay, every stop plays. Without the sample products, use **Get a month for £12** instead.
2. Tick off a stop. Sign in on another browser to find the same journal.
3. Open `/en/shop` and order a folded map as a guest. In Studio, mark the order as packed. The page at `/en/order` then shows that it is ready to collect.
4. Open `/en/shop` and add three packs of postcards. Choose collection. The shop should offer a 15% discount and ask for £15.30.
5. Start a new basket with the recording and the folded map. Choose collection and apply `HARBOUR10` and `WALK-DEMO-GIFT-500`. The £10.80 order needs a £5.80 payment. In Studio, refund the payment and check the gift card balance and stock.

Each paid recording starts a journal in a background job. On Mondays at 09:00 London time, `check-calendar` checks for an upcoming walk in each language. Both handlers and the postcard discount are in `pakshi.config.ts`.

To try a missing purchase, copy the **Checkout ID** on the purchase page. Sign in with a different account on `/fr/audio/harbour-loop`. Open **Signaler un problème**, paste the ID and choose **Obtenir une référence**. The club can use the reference for 24 hours. The recording stays locked for that account.

Run `pnpm dev` next time to keep your data. Use `pnpm exec pakshi dev --fresh` for an empty, disposable environment. Keep the staff header, invitation, and preview links private.
