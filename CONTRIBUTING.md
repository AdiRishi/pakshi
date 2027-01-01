# Contribute to Pakshi

Read [AGENTS.md](AGENTS.md) before you start. Use the Node version in [.node-version](.node-version) and the pnpm version in [package.json](package.json). Run `pnpm install` at the repository root.

## Find the code

A site runs on two Cloudflare Workers. The site Worker serves the pages and runs the owner's code. It imports the SDK in [packages/pakshi](packages/pakshi) and calls the [Runtime Worker](apps/runtime). The Runtime keeps each site's database in a separate Durable Object.

- Find Runtime features such as accounts and payments in [modules](modules).
- Find the staff interface in [apps/studio](apps/studio).
- See [cloud](cloud) for the code that runs a Pakshi Cloud installation.

[Choose an example](examples/README.md) to find the site code and tests for a particular task. Run `pnpm docs:dev` to read the [guides](docs/what-to-use.mdx) locally.

## Engineering standard

- Define a business rule once. A paid order on hold belongs in the paid list, and its detail page must still prevent shipment. Test both decisions through the staff API.
- Derive types from the contract that owns them. [Order type tests](packages/pakshi/tests/types/orders.ts) check what staff can read and what a visitor with a receipt link cannot see.
- Bind a write to the revision the person reviewed. If another staff member changes a [failed job](packages/kernel/src/attention/failed-jobs.ts), ask for a fresh review before retrying it.
- Keep network calls outside [database transactions](packages/module/src/database/database.ts). After a wait, recheck the facts that authorize the write. A draft can change while publication checks run.
- Reuse the same operation ID when retrying a payment. A lost reply leaves the result unknown. Distinguish that from a refusal, a pending transfer and a confirmed refund.
- Let staff ask what became of a save whose reply was lost. Give the operation an input that names the decision, say so with `recorded: "once"` in its contract, and do the work in [`recorded`](packages/module/src/operations/recorded.ts). Check permissions before it and revisions inside it. Prove the decision with a row that the work already writes, and add a table only if there is none. In Studio, send it through [`useRecorded`](apps/studio/src/mutations/use-recorded.ts), which keeps the key until something is saved. A refusal proves nothing about an earlier request without an answer, because that can still arrive. [Stock](modules/shop/src/stock/actions.ts) shows the whole path.
- Keep one copy of the saved record. In [ActionForm](packages/pakshi/src/react/action-form.tsx), preserve edits made after submission when the earlier request succeeds.
- Explain constraints that the code cannot show. [Switching a release](packages/deploy/src/site/versions/replace-live.ts) explains why checking the current version still leaves a race.

In the PR, name the regression each new test catches. Start with a public operation and use real local storage where it matters. Check that the test fails for the intended reason before applying the fix.

## Release an alpha

Run `pnpm changeset` for a change that ships to users. Pick the package that delivers it and describe what changes for the user. Its text becomes the release note, so include any upgrade steps. Commit the generated Markdown file with the change.

- Choose `pakshi` for the site SDK and installed guides.
- Choose `@pakshi/cli` for the CLI and the Runtime, Studio and hosting code it bundles.
- Choose `@pakshi/module` for the module SDK and `create-pakshi` for the starter.

All four packages share a version. Internal changes that don't affect the published packages need no changeset.

After a merge to `main`, [the release workflow](.github/workflows/release.yml) runs CI. If CI passes, it deploys the docs and starts [the package jobs](.github/workflows/packages.yml), which open or update one version PR. The Changesets Release App creates the PR so CI starts automatically. Merge that PR when ready to release.

The package jobs publish prerelease versions such as `0.1.0-alpha.1` under `alpha`. npm scans each new version before anyone can install it, so the last job waits up to an hour for all four packages before it moves `latest` to that version. New sites pin the SDK and CLI versions. It then publishes one [GitHub release](https://github.com/AdiRishi/pakshi/releases) with the changes grouped by the packages they affect. To resume a partial release, re-run the failed jobs of that release's run. Changesets skips versions already on npm.

The version job uses the `changesets` environment, which only allows runs on `main`. Keep the app's client ID in the `CHANGESETS_RELEASE_CLIENT_ID` variable and its private key in the `CHANGESETS_RELEASE_PRIVATE_KEY` secret. The job requests a short-lived token for this repository with write access to contents and pull requests.

Each package trusts `AdiRishi/pakshi`, workflow `release.yml`, environment `npm`. npm checks the workflow that starts the run, so keep the name `release.yml` even though the publish job is in `packages.yml`. Enable both **Allow npm publish** and **Allow npm dist-tag** in each package’s trusted publisher settings. Only `main` can deploy to that environment. GitHub supplies a short-lived identity for the publish job. No npm token is needed.

Changesets stays in [prerelease mode](https://changesets.dev/guide/prereleases) until someone runs `pnpm changeset pre exit`. A stable release also requires changing the workflow's alpha checks and tag policy.

## Check a change

```sh
pnpm lint
pnpm typecheck
pnpm check:boundaries
pnpm check:exports
pnpm check:tests
pnpm test
```

`pnpm typecheck` runs TSRS through the pinned Effect toolchain. Keep `tsc` for builds, the starter and checks against packed packages. Installing `tsrs` directly also changes the lint engine that Oxlint selects in editors.

Give each workspace with a `tsconfig.json` a `typecheck` script. Include its test projects and type examples. `pnpm check:tests` checks for missing scripts. CI also runs the compiler, package boundary checks and tests. Reviewers check names, comments and transaction boundaries.

Run `pnpm lint:fix` to apply lint fixes and format the code. To regenerate the compiler messages in `ERRORS.md`, run `node tests/types/check.ts --write` in `packages/pakshi` or `packages/pakshi-module`.

### Choose tests

Run these commands at the repository root. To run one Vitest case in Node or a Worker, give its file and full name.

```sh
pnpm test:case modules/access/tests/integration/access.test.ts 'removes all course gifts without revoking a purchase'
```

Use the expanded name for a parameterized row. Include suite names as in `suite > test`. If the name doesn't match, the command prints the available names. It fails on a missing, skipped or ambiguous case. Duplicate matches can run before Vitest reports the error.

Worker line numbers can refer to transformed code. In Node, you can also select a declaration by its source line.

| Scope                                             | Command                                                              |
| ------------------------------------------------- | -------------------------------------------------------------------- |
| One Node declaration by source line               | `pnpm test --filter=@repo/payments -- tests/unit/periods.test.ts:27` |
| All tests in the shop module                      | `pnpm test --filter=@repo/shop`                                      |
| Order tests in payments, shop and the guide       | `pnpm test:files orders.test.ts`                                     |
| Unit test folders                                 | `pnpm test:files tests/unit/`                                        |
| Integration test folders                          | `pnpm test:files tests/integration/`                                 |
| End-to-end journeys only                          | `pnpm test:files tests/journeys/`                                    |
| Journeys and integration tests in tooling/e2e     | `pnpm test --filter=@repo/e2e`                                       |
| Example sites                                     | `pnpm test --filter='./examples/*'`                                  |
| Guide checks                                      | `pnpm test --filter=@repo/docs`                                      |
| Tests affected since the branch split from main   | `TURBO_SCM_BASE=origin/main pnpm test --affected`                    |
| All packages, including examples and guide checks | `pnpm test`                                                          |

`test:files` matches paths inside each package. For example, `pnpm test:files shop` finds `shop.test.ts` and Studio's `tests/unit/shop/` and `tests/integration/shop/` folders. Use `--filter=@repo/shop` for the whole module. A file filter that matches nothing fails.

The folder filters skip tests elsewhere, including most example site tests and the Runtime's deployment and preview tests. Use `pnpm test` for the whole suite.

When `siteFormat` or `commandVersion` changes, rebuild both [compatibility fixtures](tooling/e2e/scripts/build-earlier.ts). The saved command checks the site format before deployment. Keep the saved sites for every format the Runtime still accepts.

```sh
pnpm compile --filter=@repo/e2e...
pnpm --filter @repo/e2e exec node scripts/build-earlier.ts
pnpm test:files earlier.test.ts
```

The root test commands run up to two Turbo tasks at once. Each package can start several Vitest workers, servers or browsers. Override the limit with `pnpm test --concurrency=4` or set `TURBO_CONCURRENCY` for all three commands.

On a busy machine, `VITEST_MAX_WORKERS=1 pnpm test` limits each package to one Vitest worker. The variable also works with `test:files` and `test:case`. Vitest gives it precedence over `--maxWorkers` and package settings.

By default, `pnpm test` prints console logs only for failing tests and skips cached logs. Use `pnpm test --output-logs=full -- --silent=false` to see all logs.

These commands include filters in the test cache key. Changing the filter reuses compiled packages. Pass test arguments through `pnpm test`. Passing them directly to `turbo run test --` also changes every compile key. Avoid `--only`. It skips compilation dependencies and can run an old build or reuse an outdated result, even after you change a fixture.

Compile keys leave out `tests/`. If a test uses files from another package's `tests/` folder, list them under `inputs` for `test` and `typecheck` in its own `turbo.json`, as [tooling/e2e](tooling/e2e/turbo.json) does. Otherwise Turbo replays the old result after they change.

Under Turbo, the simulated Runtime tests use the local Worker bundle. The preview, deployed and following tests use the production bundle. For source locations in stack traces, run `pnpm compile --filter=@repo/runtime` and then run Vitest directly, for example `pnpm --filter=@repo/runtime exec vitest run tests/integration/database.test.ts`.
