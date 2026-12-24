# Work on this Pakshi site

Use Node 26 and the pnpm version in `package.json`. Keep the lockfile and local package archives together. Run `pnpm install --frozen-lockfile` in a recovered project.

## Understand the site

Read `README.md` and `pakshi.config.ts`. Run `pnpm exec pakshi docs` for examples that use this site's module names and fields. The framing workshop is an example. Replace the business details and layout with the owner's brief. Set `timeZone` in `pakshi.config.ts` to where the business is, because Studio shows every time in that zone.

Keep business rules in server code. Use the typed client from the request context for access to Pakshi. Staff manage published entries in Studio. Preserve their edits, collection names, and field identities when you change the design.

## Run and verify

Run `pnpm dev` to keep local content between runs. Use `pnpm exec pakshi dev --fresh` for a disposable site. For first access, add `--owner` followed by the owner's email. Give the owner the path in `inviteFile` privately. Keep the invitation, preview tokens, and staff header out of logs and chat.

1. Run `pnpm check` to build and check the installed site.
2. Open the site in a browser and verify the main visitor task on desktop and mobile.
3. In Studio, save a draft and open its preview. The public page should still show the published version.
4. Publish the change on the disposable site. Reload the page and confirm the change appears without rebuilding.

Give the owner the addresses, steps to try the site, and instructions for editing it. Explain which services were simulated. Publish to production only when authorised.
