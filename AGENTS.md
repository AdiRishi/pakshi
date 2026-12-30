# Working on Pakshi

Pakshi is a TypeScript framework for building websites on Cloudflare Workers. A coding agent builds the site from the owner's brief. Staff run it in Studio.

For Effect code, read [the guide for the pinned version](.repos/effect/LLMS.md) and check the matching source in `.repos/effect/`. Keep that tree read-only.

## Runtime and Studio

- Define built-in module calls in the module's contract. The SDK and Studio derive their types from [the site and staff calls](modules/all/src/contracts.ts).
- Enforce staff permissions in the Runtime even when Studio hides the action. A separate staff app can make the same call.
- Apply a confirmed action to the revision staff reviewed. If a colleague changes it, [ask staff to confirm again](apps/studio/tests/integration/site-actions.test.tsx).
- Keep network and bucket operations outside [Database transactions](packages/module/src/database/database.ts). The site's Durable Object rolls back a transaction if the work has to wait.
- Leave released [migrations](packages/module/src/database/migrations.ts) intact and append new ones. The previous Runtime must still work with the upgraded tables during deployment and after a rollback.

## Updating instructions for site builders

- The README sends agents to [the public guide](docs/agents.mdx). The SDK builds its `llms.txt` index from [what-to-use.mdx](docs/what-to-use.mdx). Link new task guides there.
- Edit [the generator template](apps/create-pakshi/template/AGENTS.md) to change the instructions new sites receive. [The starter's own instructions](examples/starter/AGENTS.md) are for contributors.

## Checking a change

Use [the root test commands](CONTRIBUTING.md#choose-tests) to narrow a run. Turbo's `--only` skips compilation and can test stale builds.

- For wire contract changes, run `pnpm test:files promise.test.ts`. Review any incompatibility before updating the recorded contracts.
- For guides or the generator template, run `pnpm test --filter=@repo/docs` to check against the packaged SDK. For changes to what new sites receive, also run `pnpm test --filter=create-pakshi`.
