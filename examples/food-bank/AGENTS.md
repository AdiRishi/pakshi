# Working on this site

This site runs on Pakshi. You haven't seen this framework before, so don't guess its names. Look at how this site does something similar, and read the comments in the types in `node_modules/pakshi` for an exact name.

`src/site.ts` says what the site stores and which features it has. Everything else imports `site` from it.

## Commands

- `npm run dev` starts the site and Studio, where staff work, and prints both addresses.
- `npm run check` builds the site, runs the tests and checks the types. It must pass before you are done.

## Mistakes that no error shows

- `list({ limit: 100 })` brings 100, also if there are more. For all of them use `all()`, and for their number `total: true`.
- Reads leave private fields out. With `withPrivate: true`, look at `opened`, and return only the fields that the page needs. `site.system` opens everything, so check who is asking first.
- `site` acts for the visitor. Of the records, `site.data` has only their own. `site.system` acts for the business and reaches everybody's, so check who is asking before a page returns them. In `src/handlers` only `site.system` works.
- Give an action to `<ActionForm>` or to `useAction`. Only the form keeps what somebody typed while they sign in, and then goes on by itself.
- Anybody can call a query and an action with any input, also without your page. Check in `run` who is asking.
- The page in `returnTo` doesn't prove that somebody paid. The `payment.paid` event and `site.access` do.
- Show money with `price.text`. `price.minorUnits` is in pence or paise.
