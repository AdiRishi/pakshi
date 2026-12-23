# Operate a versioned site workflow

Start with the [installed booking example](../../examples/reservations/README.md#keep-a-booking-open-across-a-release). The [terms workflow](../../examples/reservations/src/workflows/terms.ts) runs in a starter site without an extension. The [booking workflow](../../examples/reservations/src/workflows/booking.ts) also reserves a seat through a trusted module.

## Build the workflow

1. Put the default export of `defineWorkflow({ site, input, run })` in `src/workflows/<name>.ts`. Import `defineWorkflow` from `pakshi/workflow`. Use a lowercase name that starts with a letter and contains up to 63 letters, digits and hyphens.
2. Give `input` a parser such as a Zod schema. Put the SDK clients for approved extensions in `site.modules`. The Runtime gives each call a fresh caller with no visitor or guest session.
3. Put external effects in `step.do`. Use a different event type for each wait. Check the live record and permission before committing a decision. A repeated step must leave the same business outcome.
4. Run `pnpm check`. The CLI bundles each workflow as a separate ES module that exports `SiteWorkflow`. The sealed build records the exact bytes, their SHA-256 digest and the `modules-v2` SDK contract.

Use `pnpm dev` to reload source changes. Use `pnpm exec pakshi dev --built` to run the saved bundles. Keep `.pakshi/data` across restarts. The `--fresh` flag starts an isolated database and removes it on exit.

## Start and inspect a run

Use the site's staff URL. Sign in with `workflows.manage` or use the private operator header file. Keep these credentials out of the Site Worker. Paths in the table are relative to the staff URL.

| Method and path               | Request body                                                     | Result                                                              |
| ----------------------------- | ---------------------------------------------------------------- | ------------------------------------------------------------------- |
| `POST workflows`              | `{"name":"booking","key":"bay-1","input":{"bookingId":"bay-1"}}` | A durable run ID, its revision, SDK, status and issue               |
| `GET workflows`               | None                                                             | The active workflows and the latest 50 runs, newest first           |
| `GET workflows/<id>`          | None                                                             | The current report, including the JSON output after completion      |
| `POST workflows/<id>/signals` | `{"type":"staff-decision","payload":{"approved":true}}`          | The report after the Runtime saves the signal and attempts delivery |

The key identifies one business operation within the workflow and environment. Retry a start with the same key and input. Retry a signal with the same type and payload. A different input or payload returns HTTP 409. The Runtime limits each input, signal payload and stored result to 1 MiB. The workflow parses its own input when it runs.

A `pending` start or `signal_pending` issue means D1 saved the work. Recovery checks up to ten open runs per turn. Inspecting a pending run never starts it. The host can report `running` while the workflow waits for an event.

## Publish and recover

### Standalone

Use the ordinary [standalone release commands](../../README.md). Grant the operator permission to manage Cloudflare Workflows and Workers. Upgrade a Runtime that predates workflow support before publishing the first workflow.

The CLI gives each revision its own private Worker. Its only binding calls `WorkflowOperations` on the installed Runtime. New bindings can change the Runtime version ID. The CLI reads the installed code and inherits the credentials and storage from that exact version. Only `pakshi upgrade` selects new Runtime code.

If activation loses its reply, retry the same release. The CLI checks the exact pending version before switching the site. While a site switch is unresolved, new starts return HTTP 409. Staff can still send decisions and retry existing keys. Use [standalone reconciliation](../../docs/operations/releases.mdx#recover-a-standalone-activation) for unresolved requests. A trusted operator can send `POST workflow-catalogue/recover` to run one recovery turn.

### Managed

Run [managed setup](../../tooling/managed/README.md#set-up-the-host) before publishing. Upgrade existing projects to install the private host binding. Production and previews have separate workflow hosts, Runtime namespaces and private R2 buckets.

The control Worker checks the sealed bundles and stores them by environment and revision. The [dynamic host](src/host.ts) checks the checksum and preview expiry before it loads code or forwards an SDK request. The loaded Worker gets one connection for its run and no outbound network access.

The R2 route selects the workflow revisions and deployment number. If a switch stops before D1 confirms the selection, new starts return HTTP 409. Retry the selected build or wait for the next recovery turn. A delayed request cannot replace a newer selection. The ledger keeps the same environment ID across Runtime upgrades. Each run retains the connection to the Runtime that started it.

### Retain an open revision

Keep each open run's code, module operations and bindings. Removing the source from a new build stops fresh starts and preserves open runs. A missing standalone binding reports `binding_unavailable`. A withdrawn managed bundle stops the run with `missing_code`. Never substitute newer code for a missing revision. The publisher leaves old Workers and R2 objects in place.

## Verify locally

Run these checks at the workspace root.

```sh
pnpm exec turbo run compile build typecheck test --filter=@repo/workflow-host --filter=@repo/workflow-protocol --filter=@repo/managed --filter=@repo/standalone --cache=local:
pnpm exec turbo run test --filter=@repo/journeys -- modules.spec.ts
```

The managed tests use a local service in place of a remote dispatch namespace. Complete the [deployed isolation and upgrade checks](../../docs/contributing/verification.mdx) on the target account.
