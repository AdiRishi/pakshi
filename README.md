# Pakshi

Pakshi is a TypeScript framework for sites on Cloudflare Workers. You give a coding agent [one page](https://adirishi.github.io/pakshi/agents.md) and a brief, and it builds the site. The owner's staff then run it in Studio. A site can have editable pages, records, bookings, forms, visitor accounts, files, a shop, email and scheduled jobs.

![Studio shows the selected enquiry, contact address, answers, and delivery status beside the inbox.](.github/images/studio-inbox.png)

The same site runs on your computer, in your own Cloudflare account, or on [Pakshi Cloud](tooling/managed/README.md), which you can install for other people's sites.

Nothing is on npm yet, and Pakshi only takes test payments. The [roadmap](ROADMAP.md) says what is left.

## Try it

Use Node 26 and pnpm 12.30.1.

```sh
pnpm install --frozen-lockfile
pnpm demo
```

This runs a walking club's site with bookings, paid recordings and a shop. The terminal prints the addresses and a private link to Studio. Nothing leaves your computer, and Ctrl+C deletes it all.

| Example                                           | What it shows                                                          |
| ------------------------------------------------- | ---------------------------------------------------------------------- |
| [starter](examples/starter/README.md)             | What every new site begins as. `pnpm demo starter`                     |
| [weekend-walks](examples/weekend-walks/README.md) | Almost everything Pakshi can do, in two languages. `pnpm demo`         |
| [repair-shop](examples/repair-shop/README.md)     | Customers with accounts and private histories. `pnpm demo repair-shop` |
| [reservations](examples/reservations/README.md)   | A module of your own.                                                  |

## Make a site

```sh
pnpm preview:local ../my-site
cd ../my-site
pnpm dev --owner owner@example.com
```

Choose an empty folder outside this checkout. Add `--example repair-shop` to start from another example. In the new site, `pnpm exec pakshi docs` lists the guides, from records to going live. They're also [on the website](https://adirishi.github.io/pakshi/agents).

## Work on Pakshi

Read [AGENTS.md](AGENTS.md) first. `pnpm lint`, `pnpm typecheck`, `pnpm check:boundaries` and `pnpm test` check a change. For the browser tests, install Chromium first:

```sh
pnpm --filter @repo/journeys exec playwright install chromium --only-shell
pnpm exec turbo run test --filter=@repo/journeys
```

### Check a live deployment

This creates a public test site in your Cloudflare account, takes it through deployments, rollbacks and a backup, and deletes it again. It takes 15 to 30 minutes. Choose a name that no site uses. Add `--domain` once or twice with unused hostnames in the account to check domains too.

```sh
pnpm check:live --account-id "$CLOUDFLARE_ACCOUNT_ID" --name pakshi-live-check
```
