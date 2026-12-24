# Work on this Pakshi site

This site starts as a fictional framing workshop. Replace its business, text and design with the owner's. Set `timeZone` in `pakshi.config.ts` to where the business is, because Studio shows every time in that zone. `README.md` says which file holds what.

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
