# Tamar Valley Food Bank

The back office and the website of a food bank with one warehouse, two vans, four staff and thirty volunteers. The food bank, its address and its phone number are invented.

## Who works where

| Who        | Where        | What they do                                                                                        |
| ---------- | ------------ | --------------------------------------------------------------------------------------------------- |
| Staff      | Studio       | Everything: foods and shelves, stock, partners, families, reports, invitations                      |
| Volunteers | `/work`      | Today's parcels and vans, and food that comes in. No other day, and no list of the stock to change. |
| Partners   | `/partners`  | Send a family, and see what happened to the families that they sent                                 |
| Everybody  | `/`, `/help` | What is short this week, opening times, an offer to volunteer                                       |

Volunteers and partners sign in with a code by email. Only people whom staff invited get in.

- **A volunteer** fills in the form on `/help`, and staff press **Take on** under **Offers to volunteer**. Staff who also pack do the same.
- **A partner's colleague** is invited with **Invite a person** on the partner.
- **To stop somebody,** delete their account under **People**. Taking the tick away from **May send families** stops a whole partner.

## Run it

```sh
pnpm install && pnpm compile   # once, at the root of the repository
pnpm dev                       # the site and Studio
pnpm check                     # tests and types
```

A new site is empty. In Studio, add the foods with their shelves, then a partner, and press **Invite a person** there. The code to sign in is in the terminal.

## Rules, and where they are

- **Nobody gets food that is gone.** `packParcel` in `src/server/parcels.ts` takes the food and marks the parcel in one `site.batch`. If two people take the last box, one of them reads that it is gone.
- **The oldest date goes first,** and nothing past its date: `src/server/stock.ts`.
- **14 parcels for each van and day:** `capacity` in `src/site.ts`.
- **A seventh visit in half a year needs a yes.** We recognise a family by its phone number. Staff get an email and press **Yes, plan it**. The partner only reads that we are checking: `src/server/referrals.ts`.
- **Families are deleted after eleven months.** Pakshi keeps deleted records for 30 more days, so nothing is left after a year. The numbers for the council are counted every night from the parcels that somebody marked as handed over, and they stay: `src/server/council.ts`.
- **Monday at 7:** the email about what is short and what to use soon goes to staff who want emails: `src/handlers/stock.ts`.

## What it shows of Pakshi

Records with `capacity`, `unique` and private fields, `site.batch`, accounts by invitation, a form, jobs, buttons and reports in Studio, and tests that move the clock.

## Before it opens

- Put the real address, phone number and opening days into **Opening times and address** in Studio.
- Change `email.from` in `src/site.ts` to a domain of the food bank.
- Mark what each food contains. The packing list hides food from families who can't eat it only if staff filled that in.
- Read `/privacy` with whoever is responsible for data protection.
