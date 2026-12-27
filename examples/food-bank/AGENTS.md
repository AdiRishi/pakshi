# Working on Tamar Valley Food Bank

Use the [local walkthrough](README.md) to check a change as a volunteer, a referring partner and the Studio owner. Run `pnpm check` in this directory before finishing.

- Check access in each query and action before using `site.system`. Volunteers see today's planned parcels. A partner sees only its own referrals while active. Keep names, phone numbers and addresses off public pages.
- For stock changes, use `readStock` in `src/server/stock.ts`. Keep the conditional parcel update and lot deductions in one batch in `src/server/parcels.ts`.
- Use `site.today()` for warehouse dates. [The test site](tests/food-bank.ts) starts on Monday 4 January 2027 with empty shelves. Use its separate visitors to check who can see and change a parcel.
