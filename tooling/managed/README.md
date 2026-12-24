# Run a private Pakshi Cloud installation

This operator tool runs in a trusted checkout. It installs a shared dispatcher, separate production and preview SDK gateways, a control Worker, and a workers.dev address for each configured target. It needs access to Workers for Platforms, Workers, Workflows, Dynamic Workers, R2 and D1. It does not accept public signups or run build scripts.

## Set up the host

Use a private state directory outside the site and the repository. Back it up as a unit. It contains the Alchemy state, the installation identity, and the operator, visitor, and Runtime credentials. Run commands against one copy of this directory. The operator serializes changes using a local SQLite lock.

Set `CLOUDFLARE_ACCOUNT_ID` and use the corresponding Alchemy profile or `CLOUDFLARE_API_TOKEN`. Choose a short installation name. Create the directory with mode 0700 and put the following in `host.json`, replacing the example account ID.

```json
{
  "name": "private",
  "accountId": "00000000000000000000000000000000",
  "projects": [
    {
      "project": "walks",
      "owner": "club",
      "environment": "production",
      "mode": "simulated",
      "grants": [{ "operator": "guide", "role": "staff" }]
    }
  ]
}
```

Use a distinct project slug for each target. To add an isolated preview, set its `environment` to `preview`, its `mode` to `simulated`, and its `expiresAt` to a future Unix timestamp in milliseconds. Expiry stops serving requests. Operators retain the build and data for inspection. This private host has no automatic cleanup.

From the Pakshi repository, run the following commands. Use absolute paths for all files and directories.

```sh
pnpm install --frozen-lockfile
pnpm exec turbo run compile --filter=@repo/managed...
pnpm --filter @repo/managed operator "$STATE" setup
```

Setup installs a private workflow host and code bucket for each of production and previews. Keep the two Runtime namespaces and code buckets separate. For a project that predates this setup, run [the Runtime upgrade](#upgrade-a-projects-runtime) before publishing its first [workflow](../../apps/workflow-host/README.md).

Setup creates a separate R2 bucket for draft preview tickets. The dispatcher checks expiry on every preview request. R2 removes abandoned tickets under `draft-previews/` after one day. This rule leaves the build bucket untouched.

Setup generates credentials in `$STATE/credentials`. A grant change takes effect when you run setup again. A reader can list and retrieve builds, a builder can also upload, and a publisher can request publication through the operator. Activation requires the host's separate credential. Staff can use the staff API. The owner has all project permissions. The host operator controls the account and can act as any of these identities. Give other clients only their own token.

## Publish a reviewed build

Build the site in its own directory, without deployment credentials, using `pnpm build`. Transfer the file `.pakshi/builds/<build-id>` to the operator. Use a trusted channel and check the selected ID. The file contains source as well as executable code. Keep secrets out of source and public files.

For a project in `"mode": "production"`, supply the same provider settings on every publish, rollback, Runtime upgrade, and retry. Load them into the operator process from private storage. Keep them out of the build, command line, and logs.

| Enabled capability | Settings                                                                                                                                                                                      |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Email              | Set `PAKSHI_EMAIL_FROM` to an address of a domain that is set up in Cloudflare Email Service.                                                                                                 |
| Form email         | For `notify: "duty"`, set `PAKSHI_FORMS_DUTY_EMAIL` to the address that receives notifications.                                                                                               |
| Form webhooks      | For `webhook: "crm"`, supply the public HTTPS endpoint in `PAKSHI_FORMS_CRM_URL` and the [signing key](../../docs/capabilities/forms.mdx#send-a-signed-webhook) in `PAKSHI_FORMS_CRM_SECRET`. |

If the site [declares settings of its own](../../docs/operations/hosting.mdx#secrets-for-a-teams-own-integrations), also set each `PAKSHI_SITE_*` name that the operator asks for. These are needed in every mode, so give a simulated project or a preview test values of its own. To change a value, set the new one and publish the same build ID again.

Use `"mode": "simulated"` to test without sending email or contacting a webhook. The operator ignores production provider credentials in this mode. To read simulated email and sign-in codes, send `null` as JSON in a POST request to `api/email/testInbox` relative to the returned `staff` URL. Use the project owner's `headerFile`. Keep this header and the codes private.

```sh
pnpm --filter @repo/managed operator "$STATE" publish walks "$BUILD_FILE"
pnpm --filter @repo/managed operator "$STATE" publish walks "$PREVIOUS_BUILD_ID"
pnpm --filter @repo/managed operator "$STATE" pull walks "$BUILD_ID" "$NEW_DIRECTORY"
```

The first command stores the build in R2. The second rolls back by publishing an existing build ID. The last retrieves source without installing dependencies or executing site code. The operator uses the owner unless `PAKSHI_OPERATOR` selects a configured identity. The first publish installs the Runtime. Later site releases and rollbacks use the active Runtime.

You can [add fields and collections](../../docs/architecture/migrations.mdx#what-reaches-a-release) to the installed modules. Keep other module settings and provider connections unchanged. Run `setup` and `upgrade-runtime` first for a host that predates collection revisions. Retain the build identified by `installationBuild` in the live route. The operator uses its configuration to verify the Runtime even after Studio has switched to a newer collection revision.

When a build enables Media, the first deployment creates a private R2 bucket for that project and environment. Only the Runtime gets the bucket binding. Keep public bucket access disabled. A site release or rollback retains the bucket and its files.

The site requires a private access credential. Use the returned `accessFile` value in the `X-Pakshi-Access` header on a POST to `/__pakshi/access` to start a browser session. The dispatcher removes that credential before calling the site. The staff URL and header file work separately. Use the [deployed release check](../journeys/README.md) to exercise both.

The operator retains previous scripts and builds. Budget for Workers, Workers for Platforms, D1, R2, and scheduled delivery checks while the host runs.

### Recover an interrupted release

Keep `operator.sqlite` with the installation's credentials and Alchemy state. The operator records a keyed fingerprint of the effective provider settings and the Runtime deployment ID. New Runtimes also carry the fingerprint. If the first upload loses its reply, repeat the command with the original settings. The operator looks for the installed Runtime before doing anything else.

For the first Runtime installation, a missing script after a timeout does not prove the upload failed. Wait for the original request to finish. If a trace confirms that the request never left the publisher, the project owner can use the specific attempt ID reported by the operator.

```sh
pnpm --filter @repo/managed operator "$STATE" publish walks "$BUILD_FILE" --confirm-not-sent "$ATTEMPT_ID"
```

The confirmation applies to one attempt. If its result is uncertain, leave the deployment blocked until Cloudflare can confirm the outcome.

If a release reports changed provider settings, restore the original values and mode. Changing a URL or signing key under the same destination name cannot update the installed Runtime. If someone replaced the Runtime, investigate the deployment before retrying. Do not delete the operator state to bypass a mismatch.

A restored operator database or a lost upload reply can leave an installed Runtime without a locally verified deployment ID. The operator checks the installed mode, storage, module configuration, site origin and email restrictions. Only the project owner can confirm the deployment when it uses real providers. A matching fingerprint alone cannot establish the values of hidden bindings. Verify every original setting against the records for that deployment, including the exact endpoint and key. If you cannot verify them, leave the live release in place.

After verification, use the Runtime deployment ID from the operator's message. You can publish the current build ID to record the settings without switching releases.

```sh
pnpm --filter @repo/managed operator "$STATE" publish walks "$BUILD_ID" --confirm-existing-runtime "$RUNTIME_DEPLOYMENT_ID"
```

This one-time confirmation cannot override a saved fingerprint or a different deployment. Older simulated projects need no confirmation.

## Upgrade a project's Runtime

Use the trusted Pakshi checkout that contains the new Runtime. Compile the operator dependencies and run `setup` as described in [Set up the host](#set-up-the-host). This updates the control Worker, dispatcher, gateways and workflow hosts so they understand both old and new bindings.

Use the configured project owner and the original state directory. The control Worker also checks the host activation credential. Restore the project's provider settings and any approved modules in `$STATE/modules.json`. Check that the new module migrations work with the running release.

```sh
pnpm --filter @repo/managed operator "$STATE" upgrade-runtime walks
```

The operator retrieves the live build from R2 and checks its ID, checksums, and `modules-v2` SDK contract. It assembles the Runtime from trusted code and initializes a new script against the existing database and buckets. It reuses the project's credentials and run ID.

The host keeps the previous site's hashed assets available for open tabs. Older hosts did not record the previous build ID. If the operator reports a missing ID after several releases, run setup and publish a different compatible build before upgrading. You can roll back to the original build first.

The operator uploads the same sealed Site Worker with a binding to the new Runtime. After the binding and readiness checks pass, one conditional R2 write switches both Workers. Check the output for the same `buildId`, a new `runtime`, and a higher `deployment`. Staff requests and scheduled work follow the new route.

If the upgrade stops, repeat the command with the same checkout and settings. Before a switch, a retry uses fresh script names so a late upload cannot replace either active Worker. If the switch succeeded but its reply was lost, the operator verifies that deployment again. A site rollback keeps the upgraded Runtime and the data.

## Invite the first Studio owner

Use a fresh project for builds in format 2. Running setup updates the control Worker. Existing projects keep their original Runtime, which cannot add modules during a site release.

Run this command as the configured project owner.

```sh
pnpm --filter @repo/managed operator "$STATE" invite-owner walks lee@example.com
```

Send the link in `inviteFile` privately to the recipient. The command does not send email. The link works once and expires after 48 hours. Run the command again to replace a lost invitation before acceptance. After acceptance, the Studio owner manages the team in Studio.

Studio uses the control Worker's address and a separate D1 database for staff accounts. A staff member can use one sign-in across projects on this host. Each project and environment has its own grants. The operator roles in `host.json` give no browser access.

## Reset a Studio password

Verify the member's identity and staff email privately. Select a project where they are a current member. Run the command on the trusted host as the configured project owner. It also requires the host's activation credential because a reset affects every project on the account.

```sh
pnpm --filter @repo/managed operator "$STATE" reset-password walks lee@example.com
```

Share the link in `resetFile` only with that person. The link expires after 30 minutes. A replacement cancels the previous link. [Resetting the password](../../docs/capabilities/identity.mdx#reset-a-studio-password) ends the member's Studio sessions and preserves their grants.

## Connect a production domain

Run these commands on the trusted host after publishing a production build. Use the configured project owner. The operator checks the owner session and the host activation credential. A grant to publish builds does not grant domain access.

Choose a new subdomain such as `walks.example.com`. Keep the original `workers.dev` address for publication checks and draft previews. Keep staff credentials on the control Worker's address. Use credentials that can read Workers, zones, Worker routes and DNS records, and manage the selected type of domain.

### Start an attachment

Pick one of these configurations.

- For an unused subdomain in the host's Cloudflare account, set `ZONE_ID` to its active zone. Check for conflicting DNS records, wildcard records, or Worker routes before you start.

  ```sh
  pnpm --filter @repo/managed operator "$STATE" domain walks attach walks.example.com --zone-id "$ZONE_ID"
  ```

- For an external domain, use a dedicated Cloudflare for SaaS zone in the host account. Set `SAAS_ZONE_ID` to the provider zone ID. Set `CNAME_TARGET` to the proxied hostname for its active fallback origin. The zone must already have a `*/*` route to this installation's dispatcher. The operator checks the origin and route and leaves both unchanged.

  ```sh
  pnpm --filter @repo/managed operator "$STATE" domain walks attach walks.example.com --zone-id "$SAAS_ZONE_ID" --cname "$CNAME_TARGET"
  ```

### Prove ownership and activate

1. Publish the TXT record in the `ownership-required` response at the customer's DNS provider. Use the exact name and value.
2. Run `verify` to check the TXT record and request the Cloudflare binding.

   ```sh
   pnpm --filter @repo/managed operator "$STATE" domain walks verify walks.example.com
   ```

3. For SaaS, publish the CNAME and any additional TXT records in the response. Keep the ownership record in place.
4. Repeat `verify` until it reports `active`. Only `verify` activates routing. To check DNS and certificate status without activating, run `pnpm --filter @repo/managed operator "$STATE" domain walks status walks.example.com`.

The primary hostname has its own visitor session. To connect an alias, repeat the steps for a second hostname and add `--primary walks.example.com` to its `attach` command. An alias temporarily redirects GET and HEAD requests without credentials to the verified primary. Send visitor access requests directly to the primary.

Give the operator permission to query and write the project's D1 database. The operator checks the Runtime bindings before recording the active primary as the site's custom domain. Aliases cannot handle sign-in. If D1 fails after routing starts, repeat `verify` or `status` to restore sign-in.

### Disconnect or move a hostname

Disconnect aliases before you disconnect their primary.

```sh
pnpm --filter @repo/managed operator "$STATE" domain walks detach walks.example.com
```

Detach revokes site sign-in and routing before removing the Cloudflare binding. If removal fails, repeat the command with the same state directory. Remove any DNS records you created for that attachment. A new attachment requires a new TXT value, even for a hostname the project previously used.

**Keep the hostname for seven days after you detach it.** Don't let its registration lapse and don't give it to anyone else before then. A visitor's sign-in lasts that long, and their browser still sends it to the old hostname. A new owner could use it on your main address.

Keep `operator.sqlite` with the rest of the private host state. It stores each ownership challenge and provider ID. If Cloudflare created a binding but the operator lost the response before saving the ID, inspect the binding in Cloudflare. The operator refuses to adopt or delete an unrecorded binding.

The dispatcher reads one R2 registry per installation on each custom hostname request. Concurrent edits use conditional writes. If a claim changes during an operation, check its status before retrying. Keep edits on the same operator machine.

The dispatcher gives each assignment its own cookie names and removes incoming authorization headers. Set site cookies with `Secure`, `Path=/` and no `Domain`. Review existing service workers, browser storage and cached content before reassigning a hostname. A new assignment cannot clear data already stored by visitors' browsers.

## Inspect or back up a project

Run as the project owner. To check a form submission, append its receipt to the first command. Schedule backups for a quiet period because the export can block D1 queries.

```sh
pnpm --filter @repo/managed operator "$STATE" inspect walks
pnpm --filter @repo/managed operator "$STATE" backup walks "$ARCHIVE"
```

Use `pnpm exec pakshi restore "$ARCHIVE" "$INSPECTION_DIRECTORY"` in a site checkout to verify a trusted backup. The [recovery guide](../../docs/operations/recovery.mdx) covers private storage, evidence tables and the limits of a local restore.
