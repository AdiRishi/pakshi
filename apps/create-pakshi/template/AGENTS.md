# Working on this site

1. In a new clone, install from the lockfile. Then run `npx pakshi info --json`. Check the installed versions, issues and who controls release. Read [the installed guide index](node_modules/pakshi/llms.txt). Pick the owner's task and check [limits](node_modules/pakshi/docs/limits.md). Look up exact [methods, permissions and commands](node_modules/pakshi/docs/reference.md).
2. In a fresh starter, build the home page at `/` in place of the welcome message. Trace a change through `src/site.ts`, `src/pages.ts`, `src/routes/index.tsx` and `tests/site.test.ts`. Page routes render inside `src/routes/__root.tsx`. Put `<html>`, `<head>` and `<body>` only in that root route. Add to the existing site when combining examples.
3. Run `npm run dev`. Open the site and Studio at the printed addresses. Put sample data in the running site. Change one value as staff. Reload the public page outside the preview and check that the new value replaces the old one. Try the main task on a phone. Use a `tel:` link for calls.
4. Test that change as the starter does in `tests/site.test.ts` and run `npm run check`. Tell the owner how to repeat the change and which steps you couldn't verify. [Deploy](node_modules/pakshi/docs/deploy.md) only with approval.

Stay local until the owner confirms where the site runs. Plan for [the owner's Cloudflare account](node_modules/pakshi/docs/deploy.md#deploy-standalone) unless the brief gives a Pakshi Cloud address. For Pakshi Cloud, check `destination.origin` and `destination.cloud` against the owner's brief. If either is missing or differs, stay local until the owner confirms it. Follow [the hosted setup](node_modules/pakshi/docs/organizations.md) to sign in and choose a project.

Commit `pakshi.json` and the lockfile. Keep credentials outside the site. Add the owner's decisions that the code can't explain to this file, such as who may cancel and until when. The next agent starts here.

## Choose what the site needs

Keep the owner's design. A page with [editable details](node_modules/pakshi/docs/singles.md) can be the whole site. Ask before adding a form or collecting personal data.

- **Publishing.** [Save a draft](node_modules/pakshi/docs/content.md). Check that visitors see the change only after staff publish it.
- **Bookings.** [Limit places](node_modules/pakshi/docs/records.md) and try two accounts competing for the last one. For paid bookings, see [the sailing club](node_modules/pakshi/docs/sailing-club.md).
- **Private records.** Decide who can read each record, including staff. [Test with another account](node_modules/pakshi/docs/testing.md).
- **Shop.** Use the [built-in checkout and order pages](node_modules/pakshi/docs/shop.md). Set stock, prices and delivery. Pay locally in the simulator without keys. Dispatch two items separately in Studio and check both tracking numbers as the buyer.

Queries read and actions make changes. Use `site` for the visitor. Reserve `site.system` for work the business authorizes.
