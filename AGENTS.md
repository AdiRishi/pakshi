# Working on Pakshi

Pakshi is a TypeScript framework for websites on Cloudflare Workers. A coding agent builds the site from the owner's brief. Staff run it in Studio.

Read nested `AGENTS.md` files along the path you're changing, from the root down. A change under `modules/shop/` uses both [module rules](modules/AGENTS.md) and [order rules](modules/shop/AGENTS.md). The generator template is an exception. It contains instructions for the sites it creates.

For Effect code, read [the guide for the pinned version](.repos/effect/LLMS.md) and check the matching source in `.repos/effect/`. Keep that tree read-only.

## Changes across packages

- Define built-in module calls in the module's contract. The SDK and Studio derive their types from [the site and staff calls](modules/all/src/contracts.ts).
- Enforce staff permissions in the Runtime even when Studio hides an action. [Independent staff apps](docs/studio.mdx#build-a-separate-staff-app) can call it too.
- For changes to site, CLI or module protocols, run `pnpm test:files promise.test.ts` from the root. Review incompatibilities before updating the recorded contracts. [The compatibility check](tooling/testing/src/promise.ts) distinguishes released versions from versions still in development.
- Use [the root test commands](CONTRIBUTING.md#choose-tests) to narrow a run. Turbo's `--only` skips compilation and can test stale builds.

## Instructions for site builders

- The README sends agents to [the public guide](docs/agents.mdx). The SDK builds its `llms.txt` index from [what-to-use.mdx](docs/what-to-use.mdx). Link new task guides there.
- Edit [the generator template](apps/create-pakshi/template/AGENTS.md) to change the instructions new sites receive. [The starter's own instructions](examples/starter/AGENTS.md) stay in this repository.
- Check guides and template links with `pnpm test --filter=@repo/docs`. For changes to what new sites receive, also run `pnpm test --filter=create-pakshi`.
