# Pakshi

Pakshi is a TypeScript framework for websites on Cloudflare Workers. You give a coding agent a brief, and it builds the site. The owner's staff then run it in Studio.

A site is two Workers. The site's own has the pages and the owner's code. The Runtime has everything that Pakshi does, and the site's database is inside one Durable Object of it. `packages/pakshi` is what a site imports, `modules` has the parts of the Runtime, `apps/studio` is Studio, and `cloud` hosts the sites of one organization.

## Run it

Use the Node version in `.node-version` and the pnpm version in `package.json`.

```sh
pnpm install
pnpm compile
cd examples/singing-school
pnpm dev
```

The last command prints the addresses of the site and of Studio. A new site is empty. While `pnpm dev` runs, this fills it from a second terminal:

```sh
for part in teaching courses classes concerts; do
  pnpm pakshi import $part example-content/$part --local --publish
done
```

## Check a change

```sh
pnpm lint
pnpm typecheck
pnpm check:boundaries
pnpm check:exports
pnpm test
```

`pnpm lint:fix` formats the code. `node tests/types/check.ts --write` in `packages/pakshi` or `packages/pakshi-module` writes `ERRORS.md` again, which has what the compiler says about each mistake.

Read [AGENTS.md](AGENTS.md) before you work on Pakshi. To build a site, give a coding agent [the start page](https://adirishi.github.io/pakshi/agents.md) and your brief. Find the [guides by job](docs/what-to-use.mdx) or run `pnpm docs:dev` to read them locally.
