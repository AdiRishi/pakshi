# Work on this Pakshi site

This site starts as Good Nick, a fictional bicycle repair shop. Replace the business details with the owner's.

- `src/repairs.ts` holds the repair rules. Each function returns the changes to save or the reason to refuse.
- `pakshi.config.ts` lists the staff actions, which are the buttons under each repair in Studio. The estimate action reads the published prices each time, so staff can't issue an old one.
- `src/site.functions.ts` holds the server functions. The visitor's session decides which repairs a rider can read.

Ask the owner before you change who can see a repair, when work can start or what the site promises riders. Store money in whole pence.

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

For this site, also book a repair as two riders in separate browser sessions and check that each sees only their own. Move one repair through every stage to **Collected**.
