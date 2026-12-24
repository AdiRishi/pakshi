# Work on this Pakshi site

Use Node 26 and the pnpm version in `package.json`. Keep the lockfile and installed package versions unless the owner asks for an upgrade.

## Run locally

Run `pnpm dev` to keep local data between runs. Use `pnpm exec pakshi dev --fresh` for a disposable run with fictional enquiries. The launcher prints the site and staff addresses once both are ready. Email goes to a local test inbox.

Run `pnpm exec pakshi docs` before changing the form. Check the installed guide and `pakshi.config.ts`. The questions in `src/forms/group-enquiry.ts` seed new environments. Use Studio or the staff API to edit published questions. Preserve field IDs and staff edits.

Ask the owner before changing who can read submissions or what the site promises visitors. A receipt confirms the enquiry. Only the club can confirm a date. Keep access checks on the server.

## Open Studio

For first access, run `pnpm dev --owner` with the owner's email address. Give the owner the path in `inviteFile` so they can open the link privately. Keep the link and the staff header out of chat and logs. On later runs use the printed Studio address.

## Change the calendar

Read the collections in `src/collections` and the enabled locales in `pakshi.config.ts`. Use Studio for editorial changes. Check `/en/walks` and `/fr/walks` after publishing. Preview links grant access to a private revision. Keep them out of logs.

## Change the audio walks and prices

The library pass is an offer in `src/offers.ts`, with its price and VAT rate. Everything else is a product in the shop. Sell each thing one way, so it has one price. `src/audio-walks.ts` names the shop variant that sells a walk on its own. It also lists the stops and the listening notes in both languages. Each recording's address uses the stop's position, so add new stops at the end of a walk. Keep the stop IDs, because saved journals refer to them.

Products, prices, stock, delivery methods, discounts, and gift cards belong to the shop. Change them in Studio.

A purchase keeps one key in `src/purchase-log.ts` until it is paid or expires. Keep that rule when you change a buy button. A second key can charge the buyer twice.

Signing in changes the buyer from the guest to the account. `context.site` acts for the account when there is one. `context.guestSite` always acts for the guest. A guest's basket moves to the account at sign-in.

## Verify visitor sign-in

Open `/en/account` or `/fr/account` and request a code with a fictional email address. Read the simulated code using the launcher's private test inbox command. Keep the code out of logs and chat. Check sign-in across a reload and sign out. A visitor account is separate from staff access. When creating the server SDK client, keep the guest credential and the visitor cookie in their respective options.

## Verify an enquiry

1. Run `pnpm check`.
2. Start a fresh run. Open the site, request five places, and copy the receipt.
3. Set `staff` and `headerFile` to the values in the launcher's JSON output. Set `receipt` to the visitor's reference. Keep the header file private.

   ```sh
   curl --fail --silent --show-error --header "@$headerFile" \
     --json "{\"receipt\":\"$receipt\"}" "${staff%/}/api/forms/open"
   ```

4. Check the saved answers and notification status. Repeat the request without the header and verify that it reveals no answers.

Give the owner the local addresses and steps to repeat the check. Explain which services were simulated and what remains unverified. Publishing requires a separate decision.
