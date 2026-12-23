# Connect site workflows to the Runtime

Use one D1 ledger per environment. Only trusted Runtime operations can start a run or send a signal. Keep the host binding, the ledger, and provider credentials out of site code.

## Build a workflow

1. Default export `defineWorkflow({ site, input, run })` from a file named `src/workflows/<name>.ts`. Import the helper from `pakshi/workflow`. The [booking workflow](tests/fixtures/booking.ts) uses an input schema, a typed site module, and Cloudflare's native steps.
2. Run `pnpm build`. The CLI exports the class as `SiteWorkflow` in a separate ES module, leaves `cloudflare:workers` external and computes the SHA-256 digest of the exact bytes.
3. The sealed build contains `{ name, revision, sdk }` and the bundle. The revision is the lowercase hex digest and the SDK is `modules-v2`.

## Choose a host

### Standalone

Register each compiled revision as a separate Cloudflare Workflow. Keep the old Worker, class, and binding while any run requires that revision. Give each Worker only a private `RUNTIME` binding to the [workflow operations](tests/fixtures/runtime.ts). Those operations expose `workflowInput` and `workflowInvoke`.

In the trusted Runtime, pass the active and retained bindings to `standaloneWorkflows` from `@repo/workflow-protocol/worker`.

```ts
const host = standaloneWorkflows([
  { ...original, binding: env.BOOKING_48H },
  { ...updated, binding: env.BOOKING_24H },
]);
```

### Managed

Deploy [the host entrypoint](src/index.ts) separately for production and previews. Keep its `DynamicWorkflow`, `DynamicWorkflowBinding`, and `WorkflowSdk` exports. Use `nodejs_compat` and a compatibility date that supports `ctx.exports`. The [local tests](tests/integration/workflow.test.ts) use `2026-12-01`.

Configure the trusted Worker with these bindings.

| Binding         | Value                                                                                                               |
| --------------- | ------------------------------------------------------------------------------------------------------------------- |
| `ENVIRONMENT`   | `production` or `preview`                                                                                           |
| `RUNTIMES`      | The dispatch namespace for Runtimes of that environment kind                                                        |
| `WORKFLOWS`     | The shared Cloudflare Workflow for this host's `DynamicWorkflow` class                                              |
| `LOADER`        | A Worker Loader for [Dynamic Workflows](https://developers.cloudflare.com/dynamic-workers/usage/dynamic-workflows/) |
| `WORKFLOW_CODE` | A private R2 bucket for retained bundles                                                                            |
| `LIMITS`        | JSON with `cpuMs` and `subRequests` per invocation                                                                  |

Give the Runtime a private service binding to the host's default entrypoint. Set its binding properties to `{ project, environment }`. For a preview, include `expiresAt` in Unix milliseconds. Use `runtimeName(target)` from `@repo/domains` as the ledger's environment ID.

Upload the bundle before activation. Pass the checksum to [R2](https://developers.cloudflare.com/r2/api/workers/workers-api-reference/#checksums) so the host can check it without downloading the bundle on each SDK call.

```ts
import { workflowCodeKey } from "@repo/workflow-protocol";

const key = workflowCodeKey({ environment, revision });
await bucket.put(key, bytes, { sha256: revision });
```

The host checks the target and the checksum again when a run resumes. A warm Worker can resume without loading its code again. The host also checks the retained object before forwarding SDK calls and stops the instance during reconciliation if the object is missing or mismatched. The loaded Worker receives one SDK connection for its run and [no network access](https://developers.cloudflare.com/dynamic-workers/usage/egress-control/).

## Connect the caller

1. Call `makeWorkflowRuns({ db, environment, host, sdks })` from `@repo/workflow-protocol/runtime`. Keep the same environment ID across releases. Map each supported SDK contract to a sessionless `ModuleBinding` for the site modules. Expose only the workflow operations to the host. See the [Runtime example](tests/fixtures/runtime.ts).
2. Call `initialize()` when provisioning the ledger. During a release, use `requiredRevisions()` to plan retention. Keep the fields, operations, and bindings those versions need.
3. Under the existing release lock, call `activate(active, retained)` before removing old code. Each array contains revision records. If a concurrent start requires an omitted revision, activation throws `WorkflowInUse` and leaves the previous selection intact.
4. After authorising the caller, use `start({ name, key, input })`. Reuse the business key on retry. A different input for the same key raises `WorkflowConflict`. A pending result means D1 recorded the run but the host has yet to confirm it.
5. Persist the staff decision before calling `signal(id, { type, payload })`. Use one event type per distinct wait in a run. A matching retry reuses the saved payload. A different payload for the same type raises `WorkflowConflict`.
6. Call `recover(limit)` from the trusted environment recovery task. The default turn checks ten open runs. A lost acknowledgement can cause repeat delivery. Keep external effects idempotent. In the operation that commits an offer, check the live booking, decision, and permission again.
7. Use `inspect(id)` for the status, issue, revision, and contract. Use `workflowInstanceId(report)` from `@repo/workflow-protocol` to find the Cloudflare instance. Inspecting a pending run does not dispatch it.

## Verify locally

Run the following command at the workspace root.

```sh
pnpm exec turbo run compile build typecheck test --filter=@repo/workflow-host --filter=@repo/workflow-protocol --cache=local:
```

The tests use workerd, D1, R2, Workflows, and the Worker Loader. A local private service substitutes for the remote dispatch namespace. Complete the [deployed isolation and upgrade checks](../../docs/contributing/verification.mdx) before enabling the feature.
