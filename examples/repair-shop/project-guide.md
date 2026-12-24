# Work on this Pakshi site

Use Node 26 and the pnpm version in `package.json`. Keep the lockfile and local package archives together. Run `pnpm install --frozen-lockfile` in a recovered project.

## Understand the site

Read `README.md` and `pakshi.config.ts`. Run `pnpm exec pakshi docs` for examples that use this site's module names and fields. Good Nick is an example. Replace the business details with the owner's.

- `src/repairs.ts` holds the repair rules. Each function returns the changes to save or the reason to refuse.
- `pakshi.config.ts` lists the staff actions, which are the buttons under each repair in Studio. The estimate action reads the current published prices each time, so staff cannot issue a price that has changed since they loaded the page.
- `src/site.functions.ts` holds the server functions the pages call. The visitor session decides which repairs a rider can read.
- Services live in Content. Repairs are the site's own records in `src/collections/repairs.ts`. The site's code can read all of them, so check the rider before you return one. Only the staff actions change the fields marked `readOnly`.

Preserve staff edits, collection names and field names when you change the design.

Ask the owner before you change who can see a repair, when work can start or what the site promises riders. Store money in whole pence.

## Run and verify

Run `pnpm dev` to keep local data between runs. Use `pnpm exec pakshi dev --fresh` for a disposable site. For first access, add `--owner` followed by the owner's email. Give the owner the path in `inviteFile` privately. Keep the invitation, preview tokens, sign-in codes and staff header out of logs and chat.

1. Run `pnpm check` to build the site, test the repair rules and start it.
2. In Studio, save a service as a draft and open its preview. Check that the public page is unchanged, then publish.
3. Book a repair as two riders in separate browser sessions, on desktop and mobile. Check that each rider sees only their own.
4. In Studio, issue an estimate and move one repair through every stage to **Collected**. Reload **My repairs** after each step.
5. Open Studio in two tabs. Change a repair in one, then act on it in the other. The second action must be refused.

Give the owner the addresses, steps to try the site and instructions for editing it. Explain which services were simulated. Publish to production only when authorised.
