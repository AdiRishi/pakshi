# Working on this site

Use the [guide index](node_modules/pakshi/llms.txt) for the installed version. Look up [methods, permissions and commands](node_modules/pakshi/docs/reference.md) when you need the exact API. Check [limits](node_modules/pakshi/docs/limits.md) before promising a feature. Choose the guide that matches the job.

- **Shop.** Start with [the storefront](node_modules/pakshi/docs/shop.md). Use the built-in checkout and order pages. Set stock, prices and delivery, then pay locally in the simulator without keys. Dispatch two items separately in Studio and check both tracking numbers as the buyer.
- **Bookings.** [Limit places](node_modules/pakshi/docs/records.md) and try two accounts competing for the last one. For a complete example with payment, see [the sailing club](node_modules/pakshi/docs/sailing-club.md).
- **Private records.** Decide who can read each record, including staff. [Test with another account](node_modules/pakshi/docs/testing.md).
- **Publishing.** [Define the content](node_modules/pakshi/docs/content.md). Verify that a draft stays private until staff publish it.

Start in `src/site.ts`. If you replace `home`, update `src/pages.ts`, `src/routes/index.tsx` and `tests/site.test.ts` together. Queries read and actions make changes. Use `site` for the visitor. Reserve `site.system` for work the business authorizes.

Run `npm run dev` and open both addresses. Put in real examples and try the visitor's task and the staff's next step. Run `npm run check` before handing over the site. [Deploy](node_modules/pakshi/docs/deploy.md) only with the owner's approval.
