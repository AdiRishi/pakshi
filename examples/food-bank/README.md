# Tamar Valley Food Bank

The back office and the website of a food bank with one warehouse, two vans, four staff and thirty volunteers. The food bank, its address and its phone number are invented.

## Who works where

| Who        | Where        | What they do                                                                                        |
| ---------- | ------------ | --------------------------------------------------------------------------------------------------- |
| Staff      | Studio       | Everything: foods and shelves, stock, partners, families, people, reports                           |
| Volunteers | `/work`      | Today's parcels and vans, and food that comes in. No other day, and no list of the stock to change. |
| Partners   | `/partners`  | Send a family, and see what happened to the families that they sent                                 |
| Everybody  | `/`, `/help` | What is short this week, opening times, an offer to volunteer                                       |

Volunteers and partners sign in with a code by email. Only people whom staff added get in.

- **A volunteer** fills in the form on `/help`, and staff press **Take on** under **Offers to volunteer**. Studio then sends the invitation, and the offer counts as dealt with.
- **Anybody else,** such as a partner's colleague or a member of staff who also packs, is added under **People**, with a tick at **Works in the warehouse** or a partner at **Sends families for**. Studio sends the invitation.
- **To stop somebody,** change the same fields under **People**. Taking the tick away from **May send families** stops a whole partner.

## Run it

```sh
pnpm install && pnpm compile   # once, at the root of the repository
pnpm dev                       # the site and Studio
pnpm check                     # build, tests and types
```

A new site is empty. `spreadsheets/` has a small stock and three partners. Bring them in while `pnpm dev` runs, the foods before the stock:

```sh
pnpm exec pakshi import foods spreadsheets --local
pnpm exec pakshi import lots spreadsheets --local
pnpm exec pakshi import partners spreadsheets --local
```

Then add yourself under **People**. `pnpm exec pakshi sign-in <email> --local` prints a link that signs you in, and without it the code is in the terminal.

The food bank's own spreadsheet goes the same way. Save each sheet as CSV under these names, with the same first line. In `lots.csv`, `id` is any number that stays with its row, and `foodId` is the name from `foods.csv`. Without `--local`, the rows go to the live site. A second run changes the rows that you changed and doubles nothing.

## Rules, and where they are

- **Nobody gets food that is gone.** `packParcel` in `src/server/parcels.ts` takes the food and marks the parcel in one `site.batch`. If two people take the last box, one of them reads that it is gone.
- **The oldest date goes first,** and nothing past its date: `src/server/stock.ts`.
- **14 parcels for each van and day:** `capacity` in `src/site.ts`.
- **A seventh visit in half a year needs a yes.** We recognise a family by its phone number. The family waits on Studio's first page, staff get an email, and they press **Yes, plan it**. The partner only reads that we are checking: `src/server/referrals.ts`.
- **Families are deleted for good after eleven months.** Cloudflare keeps the history of the database for 30 more days, so nothing is left after a year. A backup keeps them until somebody deletes it.
- **The council's numbers stay.** They are counted every night from the parcels that somebody marked as handed over: `src/server/council.ts`. **Download** under **Numbers for the council** gives the file to send.
- **Monday at 7:** the email about what is short and what to use soon goes to staff who want emails: `src/handlers/stock.ts`.

## What it shows of Pakshi

Records with `capacity`, `unique`, `waiting` and private fields, `site.batch`, accounts by invitation, a form with a button that deals with a message, jobs, buttons and reports in Studio, `pakshi import` with spreadsheets, and tests that choose their day and move the clock.

## Before it opens

- Put the real address, phone number and opening days into **Opening times and address** in Studio.
- Change `email.from` in `src/site.ts` to a domain of the food bank. Until that domain can send emails, `pnpm exec pakshi sign-in <email>` prints a link with which you try the live site as somebody whom you added under **People**.
- Mark what each food contains. The packing list hides food from families who can't eat it only if staff filled that in.
- Read `/privacy` with whoever is responsible for data protection.
