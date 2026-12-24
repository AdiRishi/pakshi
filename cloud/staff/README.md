# Sign in to Pakshi Cloud

The operator [invites the first person](../../tooling/managed/README.md#invite-the-first-person). [Work on a project](../../tooling/managed/README.md#work-on-a-project) says who can invite others. Every role comes with a link that the person accepts, because Pakshi Cloud doesn't check email addresses. If an address alone gave access, somebody could make an account with another person's.

## Connect the CLI

1. Set `PAKSHI_CLOUD_ORIGIN` to the control origin, or use `pakshi login --origin "$ORIGIN"`. The CLI remembers the last successful origin. Use HTTPS except on loopback.
2. Run `pakshi login` in the site directory. Use `--no-browser` to open the page yourself. Enter the code shown in your terminal within ten minutes.
3. Select a project, or choose a new project in the organization that should own it. Review the permissions. Anyone with publish access can change live site code and read new visitor submissions.
4. Select **Approve login**. Run `pakshi auth scopes` to check current access. Run `pakshi projects list` to see visible projects and revisions.

For a new project, run `pakshi projects create weekend-walks`. The CLI links this directory and applies the approved permissions to that project. It prints the addresses of the site and its Studio. Deployment is separate.

Use `pakshi login --read-only` for project metadata and permitted source reads. Sessions last seven days. To change the target, run `pakshi projects link weekend-walks` and sign in for that project. A new login cannot change the directory's existing link.

Run `pakshi auth logout` to revoke the CLI session. The browser session and per-origin project links in `.pakshi/projects` remain. The CLI stores credentials outside the project in `~/.pakshi/cloud`. Keep that directory private.

## Manage access

Select the relevant management permissions at login. Use the revision you reviewed in `pakshi projects list`. If a change conflicts, review the new revision before retrying.

```sh
pakshi projects grants
pakshi projects invite jo@example.com --role builder
pakshi projects grant jo@example.com reader --revision 2
pakshi projects grant jo@example.com remove --revision 3
pakshi organizations list
pakshi organizations members "$ORGANIZATION"
pakshi organizations invite "$ORGANIZATION" jo@example.com --role member
pakshi organizations member "$ORGANIZATION" jo@example.com admin
```

An organization owner can change memberships. A project admin can invite an outside developer to one project. For Studio, invite the person on its **Team** page. That also gives them the project role `staff`. A publisher, builder or reader needs the role `admin` before they can accept a Studio invitation.

## Issue a CI credential

Select **Issue and revoke CI credentials** and the scopes the job needs at login. Request each scope explicitly. The default lifetime is one hour.

```sh
pakshi projects credential --scope source.read --scope publish --expires-in 1800
```

Put the contents of `credentialFile` in your CI secret store as `PAKSHI_CLOUD_TOKEN`. Set `PAKSHI_CLOUD_ORIGIN` to the same control origin in the job. Check access with `pakshi auth scopes`. Keep the returned ID so the issuer or project admin can run `pakshi projects revoke-credential "$ID"`.

## Authorize another control route

Use `requireAccount(request, env)` for account metadata. For a destination, supply the required scope and organization, such as `requireAccount(request, env, "projects.create", organization)`. Pass only the verified account to registry operations.

For a project operation, call `authorizeProject(request, env, project, scope)` for each required scope. Pass the returned `actor` unchanged to the registry. Keep the actor and the account ID inside the control Worker. The Runtime receives the project's staff ID and the permitted operation grants.

Use `.catch(cloudError)` on the route promise to return known authorization and registry errors. Keep the control Worker's generic response for unexpected failures.
