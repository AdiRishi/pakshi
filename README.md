# Pakshi

Pakshi is a TypeScript framework for websites on Cloudflare Workers. You give a coding agent a brief, and it builds the site. The owner's staff then run it in Studio.

A site is two Workers. The site's own has the pages and the owner's code. The Runtime has everything that Pakshi does, and the site's database is inside one Durable Object of it. `packages/pakshi` is what a site imports, `modules` has the parts of the Runtime, `apps/studio` is Studio, and `cloud` hosts the sites of one organization.

## Run it

Use the Node version in `.node-version` and the pnpm version in `package.json`.

```sh
pnpm install
pnpm example singing-school
```

Open the visitor and Studio links in the terminal. Try marking a student present as a tutor, then check the family's account. Press Ctrl+C and run the command again to reset the school.

[Choose another example](examples/README.md) or find the code and tests for a particular task.

## Check a change

```sh
pnpm lint
pnpm typecheck
pnpm check:boundaries
pnpm check:exports
pnpm check:tests
pnpm test
```

`pnpm lint:fix` formats the code. `node tests/types/check.ts --write` in `packages/pakshi` or `packages/pakshi-module` writes `ERRORS.md` again, which has what the compiler says about each mistake.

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

On a busy machine, `VITEST_MAX_WORKERS=1 pnpm test --concurrency=2` runs up to two Turbo tasks at once with one Vitest worker per package. The variable also works with `test:files` and `test:case`. Vitest gives it precedence over `--maxWorkers` and package settings.

These commands include filters in the test cache key. Changing the filter reuses compiled packages. Pass test arguments through `pnpm test`. Passing them directly to `turbo run test --` also changes every compile key. Avoid `--only`. It skips compilation dependencies and can run an old build or reuse an outdated result, even after you change a fixture.

Under Turbo, the simulated Runtime tests use the local Worker bundle. The preview, deployed and following tests use the production bundle. For source locations in stack traces, run `pnpm compile --filter=@repo/runtime` and then run Vitest directly, for example `pnpm --filter=@repo/runtime exec vitest run tests/integration/database.test.ts`.

Read [AGENTS.md](AGENTS.md) before you work on Pakshi. To build a site, give a coding agent [the start page](https://adirishi.github.io/pakshi/agents.md) and your brief. Find the [guides by job](docs/what-to-use.mdx) or run `pnpm docs:dev` to read them locally.
