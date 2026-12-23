# Pakshi Cloud project registry

Give the registry one D1 binding for projects, preview access, and transfers. The control Worker authenticates accounts, enforces session scopes, and assigns project IDs and hostnames. Pass the verified account ID to the registry. Never take an actor's account ID from a request body.

```ts
import { createPreviews } from "@repo/previews";
import { createProjects, initializeProjects } from "@repo/projects";
import { createTransfers } from "@repo/transfers";

await initializeProjects(db);
const projects = createProjects(db);
const previews = createPreviews(db);
const transfers = createTransfers(db);
```

Run `initializeProjects` when installing the control Worker. Repeating it leaves existing rows intact. The three factories are synchronous. Their operations return promises.

## Access and revisions

Call `createOrganization({ account, organization })` for a new account's personal organization or a new team. The creator becomes the owner. Only owners can call `setMember`. A null role removes the membership. Every organization keeps at least one owner.

Owners and organization admins manage every project. Members can create projects and work on their assigned projects. A project creator, claimant, or transfer recipient gets the first admin grant. An external grantee has no right to create projects in that organization.

| Project role | Granted scopes                                |
| ------------ | --------------------------------------------- |
| `reader`     | `source.read`                                 |
| `builder`    | `source.read`, `source.write`, `preview`      |
| `publisher`  | All builder scopes and `publish`              |
| `staff`      | `staff`                                       |
| `admin`      | All scopes, including `manage` and `transfer` |

`projects.organizations(account)` lists memberships. `projects.list(account)` returns visible projects and effective roles. `grant` changes a project role. A null role removes the grant. Removing a membership deletes its grants, credentials, and outstanding transfer offers. Rejoining starts with no previous grants.

`projects.authorize({ actor, project, scope })` checks current permissions for an account or credential. Use `{ account }` for a verified account and `{ credential }` for a bearer credential. Authorize each operation separately. A staff operation still needs the environment's staff permissions. Keep artifact references inside the control Worker.

`issueCredential` returns the secret once. A credential has one project, an expiry in Unix milliseconds, and a subset of the issuer's scopes. It cannot grant `staff` or `manage`. Request `transfer` separately from routine deployment access. The issuer or a project admin can call `revokeCredential({ account, project, id })`.

Pass the reviewed `revision` to project changes. Preserve that revision in queued deployment work. `update` changes a saved project's source reference. `markPublished` permanently closes transfers and advances the revision. The publisher must serialize the production switch with this decision. A D1 batch cannot include an R2 route write.

`RegistryError.status` distinguishes invalid deadlines, denied access, stale state, and an expired preview. A conflict requires a fresh review. The Worker validates request bodies against its API contract.

## Preview lifecycle

`createAnonymous({ project, hostname, source, drafts })` creates a new project. An existing project ID or occupied hostname fails. A named project uses `start` with a verified actor and revision. A preview lasts seven days by default. All deadlines use Unix milliseconds.

Use private, project-scoped artifact references for `source` and `drafts`. The host writes these artifacts separately from the preview database, test accounts, messages, submissions, and provider settings. Keep them free of secrets. Only the host may resolve a reference.

`createAnonymous` returns three ways to access the preview.

| Value                      | Use                                                                                            |
| -------------------------- | ---------------------------------------------------------------------------------------------- |
| `project.preview.hostname` | Share the HTTPS visitor address.                                                               |
| `author`                   | Keep this credential in the creating CLI session. It grants source and preview access.         |
| `invitation`               | Deliver privately to the recipient. `redeem` exchanges it once for a temporary Studio session. |

Call `authorizeStudio` for every temporary Studio request. `replaceInvitation` requires the author credential and invalidates the prior invitation and session. Keep the author credential, invitation, session, and transfer tokens out of logs and visitor URLs. D1 stores only their digests.

`saveDrafts` records a new draft reference against a revision. `renew` requires the current draft reference, including an explicit `null` when no draft exists. It preserves the address, preview ID, drafts, and deadline. Changing the source also requires `source.write`.

`claim` checks the Studio session, deadline, revision, and destination membership in the ownership change. It saves only the source and drafts. The project stays unpublished. The author credential and temporary Studio session stop working. The original preview keeps its own isolated test environment until its deadline.

`stop` requires preview access and a revision. The trusted host can also call `revoke({ project, previewId })` to stop a specific generation. Run `expire()` on the host's cleanup schedule. The dispatcher must still check the route deadline on every request. The registry retains named projects and their saved draft references after expiry. An unclaimed project leaves only its reserved ID and revision after cleanup.

## Transfer lifecycle

`offer({ actor, project, revision, expiresAt })` replaces the previous link for an unpublished project. A credential limits the link to its own lifetime. `cancel` takes the offer ID so a delayed cancellation cannot cancel its replacement.

`inspect({ token, account, organization })` reports what will move without disclosing artifact references. Only `accept` changes ownership. It rechecks the sender, destination membership, link, publication state, and revision. A single transaction consumes the link, removes all prior project grants and credentials, and installs the new admin. The project ID stays the same.

The recipient can pass `keepDeveloper: true` to grant the sender the builder role. The default gives no new grant. Existing organization admins retain their organization permissions.

## Cleanup records

Ownership and preview changes enqueue cleanup in the same transaction. `projects.pendingCleanup()` returns up to 100 records in order. The host applies each record idempotently, then calls `projects.completeCleanup(id)`. A failed operation leaves its record available for retry. Use the recorded organization, revision, and preview ID to target the old resources.

| Reason             | Host action                                                                                                                                                    |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `claim`            | End any external anonymous Studio access. Keep the visitor deployment until its original deadline.                                                             |
| `transfer`         | Retire the former owner's environment, pending invitations, provider connections, and other host credentials. Keep the saved project artifacts.                |
| `stop` or `expire` | Remove the preview route, deployment, temporary records, and access. If `organization` is null, delete the unclaimed project's source and draft artifacts too. |

Only unclaimed stop and expiry records contain artifact references for deletion. Wait for cleanup before reusing a preview hostname or starting a new preview on the same project. External resources remain the host's responsibility.

## Verify locally

Run the integration tests against workerd and D1 from the repository root.

```sh
pnpm exec turbo run test typecheck --filter=@repo/projects --filter=@repo/previews --filter=@repo/transfers --filter=@repo/cloud-contract
```
