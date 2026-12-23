# Sign in to Pakshi Cloud

## Enable accounts on a private host

1. Set the control Worker's `CLOUD_ACCOUNTS` JSON binding to `true`. Keep the existing `STAFF_DB`, `STAFF_SECRET`, and `STAFF_ORIGIN`. Serve the account and Studio routes on that exact origin.
2. Run `await initializeCloud(env.STAFF_DB)` from `@repo/cloud-staff` when you install the Worker. The first operator invitation also runs this step. Repeating it preserves existing accounts, memberships, and projects.
3. Keep the host's operators in `CONTROL.operators`. You can start with an empty `CONTROL.projects`. Reserve existing private project IDs for the host. Register those projects through the [project registry](../projects/README.md) before enforcing Cloud roles on them.

Existing Studio accounts keep their passwords. Each account gets a personal organization on the same D1 database. Users who join through Studio after setup get one too.

## Invite a person

On the trusted host, set `PAKSHI_CLOUD_ORIGIN`, `PAKSHI_CLOUD_OPERATOR_TOKEN`, and `PAKSHI_CLOUD_ACTIVATION_TOKEN` in the operator's environment. Keep both tokens out of the site directory and the recipient's environment.

```sh
pakshi auth invite lee@example.com
```

Deliver the contents of `inviteFile` privately. The invitation expires in 48 hours and works once. A replacement invalidates the previous invitation. An invitation cannot change an existing password.

## Connect the CLI

1. Set `PAKSHI_CLOUD_ORIGIN` to the control origin, or use `pakshi login --origin "$ORIGIN"`. The CLI remembers the last successful origin. Use HTTPS except on loopback.
2. Run `pakshi login` in the site directory. Use `--no-browser` to open the page yourself. Enter the code shown in your terminal within ten minutes.
3. Select a project, or choose a new project in the organization that should own it. Review the permissions. Anyone with publish access can change live site code and read new visitor submissions.
4. Select **Approve login**. Run `pakshi auth scopes` to check current access. Run `pakshi projects list` to see visible projects and revisions.

For a new project, run `pakshi projects create weekend-walks`. The CLI links this directory and applies the approved permissions to that project. The registry reserves the ID. Deployment is separate.

Use `pakshi login --read-only` for project metadata and permitted source reads. Sessions last seven days. To change the target, run `pakshi projects link weekend-walks` and sign in for that project. A new login cannot change the directory's existing link.

Run `pakshi auth logout` to revoke the CLI session. The browser session and per-origin project links in `.pakshi/projects` remain. The CLI stores credentials outside the project in `~/.pakshi/cloud`. Keep that directory private.

## Manage access

Select the relevant management permissions at login. Use the revision you reviewed in `pakshi projects list`. If a change conflicts, review the new revision before retrying.

```sh
pakshi projects grants
pakshi projects grant jo@example.com builder --revision 1
pakshi projects grant jo@example.com remove --revision 2
pakshi organizations list
pakshi organizations members "$ORGANIZATION"
pakshi organizations member "$ORGANIZATION" jo@example.com member
```

An organization owner can change memberships. A project admin can grant an outside developer access to one project. For Studio, grant the project role `staff` or `admin` and invite the person to the environment through the existing Studio flow. Project access alone gives no environment permissions.

## Issue a CI credential

Select **Issue and revoke CI credentials** and the scopes the job needs at login. Request each scope explicitly. The default lifetime is one hour.

```sh
pakshi projects credential --scope source.read --scope preview --expires-in 1800
```

Put the contents of `credentialFile` in your CI secret store as `PAKSHI_CLOUD_TOKEN`. Set `PAKSHI_CLOUD_ORIGIN` to the same control origin in the job. Check access with `pakshi auth scopes`. Keep the returned ID so the issuer or project admin can run `pakshi projects revoke-credential "$ID"`.

## Authorize another control route

Use `requireAccount(request, env)` for account metadata. For a destination, supply the required scope and organization, such as `requireAccount(request, env, "projects.create", organization)`. Pass only the verified account to registry operations.

For a project operation, call `authorizeProject(request, env, project, scope)` for each required scope. Pass the returned `actor` unchanged to the registry. Keep the actor, account ID, and artifact references inside the control Worker. The Runtime receives the environment's staff ID and the permitted operation grants.

Use `.catch(cloudError)` on the route promise to return known authorization and registry errors. Keep the control Worker's generic response for unexpected failures.
