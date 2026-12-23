# Pakshi

Pakshi is a TypeScript framework for sites on Cloudflare Workers. This local developer preview runs a TanStack Start site and a separate Pakshi Runtime with a local D1 database. Try the Weekend Walks group enquiry as a visitor, then open the same request as staff.

## Try it locally

Use Node 26 and pnpm 12.30.1. No Cloudflare account is needed.

```sh
pnpm install --frozen-lockfile
pnpm preview:local
```

The command packs the generator, CLI and SDK, then creates a temporary project outside this repository. Run the printed `cd` command and `pnpm dev`. Keep the parent directory with the package archives while you use that project.

1. Open the site address and request five places. Copy the receipt.
2. Run the printed curl command in another terminal. Find the receipt and answers in the staff inbox. Keep the staff header file private. The CLI replaces it on each launch.
3. Stop the server and run `pnpm dev` again. Use the new curl command to read the same enquiry.

In the generated project, `pnpm exec pakshi docs` shows the installed form contract. Use `pnpm exec pakshi dev --fresh` for a disposable session. Run `pnpm check` to build, typecheck and start the compiled site against an empty database. The local `--built` flag uses the last site build with the current project configuration.

## Test a failed notification

Set `staff` and `headerFile` from the launcher's JSON output. Make the local email provider unavailable, then submit another enquiry through the site.

```sh
curl --fail --header "@$headerFile" --json '{"available":false}' -X PUT "${staff%/}/test-inbox"
```

Set `receipt` to the new reference. The submission stays readable while delivery retries. Once the notification status is `failed`, restore the provider and retry the delivery.

```sh
curl --fail --header "@$headerFile" "${staff%/}/submissions/$receipt"
curl --fail --header "@$headerFile" --json '{"available":true}' -X PUT "${staff%/}/test-inbox"
curl --fail --header "@$headerFile" -X POST "${staff%/}/submissions/$receipt/retry"
curl --fail --header "@$headerFile" "${staff%/}/test-inbox"
```

The next delivery pass adds the notification to the test inbox. No email leaves the machine.

## Verify the packaged site

Run these commands in the repository.

```sh
pnpm --filter @repo/journeys exec playwright install chromium --only-shell
pnpm exec turbo run test --filter=@repo/journeys
```

The [Forms acceptance test](docs/capabilities/forms.mdx#acceptance-test) covers guest retries, staff access, notification failures, and changing the published questions. See the [roadmap](docs/roadmap.mdx) for deployment, Studio, and the rest of the planned product.
