# Pakshi Cloud project registry

The registry keeps organizations, projects, roles and deployment credentials in one D1 database. The control Worker authenticates accounts, checks what a session may do and assigns project IDs. Pass the verified account ID to the registry. Never take an actor's account ID from a request body.

```ts
import { createProjects, initializeProjects } from "@repo/projects";

await initializeProjects(db);
const projects = createProjects(db);
```

Run `initializeProjects` when installing the control Worker. Repeating it leaves existing rows intact.

## Access and revisions

Call `createOrganization({ account, organization })` for a new account's personal organization or a new team. The creator becomes the owner. Only owners can call `setMember`. A null role removes the membership. Every organization keeps at least one owner.

Owners and organization admins manage every project. Members can create projects and work on their assigned projects. Whoever creates a project gets the first admin grant. An external grantee has no right to create projects in that organization.

| Project role | Granted scopes                                          |
| ------------ | ------------------------------------------------------- |
| `reader`     | `source.read`                                           |
| `builder`    | `source.read`, `source.write`                           |
| `publisher`  | `source.read`, `source.write`, `publish` and `diagnose` |
| `staff`      | `staff`                                                 |
| `admin`      | All scopes, including `manage`                          |

`projects.organizations(account)` lists memberships. `projects.list(account)` returns visible projects and effective roles. `grant` changes a project role. A null role removes the grant. Removing a membership deletes its grants and credentials. Rejoining starts with no previous grants.

`projects.authorize({ actor, project, scope })` checks current permissions for an account or credential. Use `{ account }` for a verified account and `{ credential }` for a bearer credential. Authorize each operation separately. A staff operation still needs the environment's staff permissions.

`issueCredential` returns the secret once. A credential has one project, an expiry in Unix milliseconds, and a subset of the issuer's scopes. It cannot grant `staff` or `manage`. The issuer or a project admin can call `revokeCredential({ account, project, id })`.

Pass the `revision` you reviewed to `grant`. It fails if the project's roles have changed since.

`RegistryError.status` is 400 for an invalid deadline, 403 for denied access and 409 for a conflict. After a conflict, read the project again. The Worker validates request bodies against its API contract.

## Verify locally

Run the integration tests against workerd and D1 from the repository root.

```sh
pnpm exec turbo run test typecheck --filter=@repo/projects --filter=@repo/cloud-contract
```
