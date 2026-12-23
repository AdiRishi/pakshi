# Weekend Walks

This example combines a bilingual calendar, a staff inbox, visitor accounts, private bookings, paid audio walks, and a small shop. Use fictional details when you try it.

Run `pnpm demo` for four upcoming walks in English and French. Follow the printed instructions to request a date and confirm it in Studio. Ctrl+C discards the demo data. To keep your own changes, start with the steps below.

1. Run `pnpm dev --owner owner@example.com`. Open the site and ask for five places. Save the receipt.
2. Open the private invitation file printed by the launcher. Follow its link to create the first Studio account. Find the receipt in **Inbox**.
3. In **Content**, publish a walk with a future start time. The public calendar at `/en/walks` shows it without a rebuild. Add a French translation and open `/fr/walks`.
4. On the site, select **Request a date**. Sign in with a fictional email address. The launcher prints a command to read the simulated sign-in inbox.
5. Choose dates. In Studio, open **Bookings** and confirm one date. Return to **My bookings** on the site to see it.

Then try the audio walks and the shop. Payments are simulated.

1. Open `/en/audio/harbour-loop` and play the first stop without signing in. Buy the walk and sign in when the site asks. After you pay, every stop plays.
2. Tick off a stop. Sign in on another browser to find the same journal.
3. Open `/en/audio` and order the printed map as a guest. In Studio, mark the order as packed. The page at `/en/order` then shows that it is ready to collect.
4. Open `/en/shop`, fill a basket, and review the order before you pay.

Run `pnpm dev` next time to keep your data. Use `pnpm exec pakshi dev --fresh` for an empty, disposable environment. Keep the staff header, invitation, and preview links private.
