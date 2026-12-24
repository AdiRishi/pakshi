# Work on this Pakshi site

This site starts as Weekend Walks, a fictional walking club with walks in two languages, forms, visitor accounts, bookings, audio walks and a shop. `README.md` shows how to try each part.

- **Form:** `src/forms/group-enquiry.ts` holds the first questions only. Staff edit the published ones in Studio. Keep the question IDs.
- **Prices:** the library pass is an offer in `src/offers.ts`. Everything else is a product in the shop, which staff change in Studio. Sell each thing one way, so that it has one price.
- **Audio walks:** `src/audio-walks.ts` lists the stops. Add new stops at the end of a walk and keep the stop IDs, because saved journals refer to them. Staff upload the sound of each stop in Studio, under **Recordings**. `src/audio.server.ts` decides who may listen.
- **Buy buttons:** a purchase keeps one key in `src/purchase-log.ts` until it is paid or expires. A second key can charge the buyer twice.
- **Guests and accounts:** `context.site` acts for the account when there is one. `context.guestSite` always acts for the guest.

Ask the owner before you change who can read enquiries or what the site promises visitors. A receipt confirms the enquiry. Only the club can confirm a date.

## Before you change anything

Run `pnpm install --frozen-lockfile`, then `pnpm exec pakshi docs`. It lists this site's records and modules, and a guide for each job. Read the guide for a job before you write code for it. The guides match the installed version, so trust them over what you remember.

Keep the lockfile and `pakshi-packages/` with the source.

## Rules

- Write business rules in server code, and decide there who may see a record.
- Keep the names of collections and fields. Staff have already filled them in.
- Never put an invitation, a password, a key or the staff header in code, logs or chat.
- Deploy only when the owner asks for it.

## When you're done

Run `pnpm check`. Do the visitor's main task in a browser, on a phone's width too, and find the result in Studio. Then follow **Hand it back** in `pnpm exec pakshi docs start`.
