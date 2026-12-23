# Run a private Pakshi Cloud installation

This operator tool runs in a trusted checkout. It installs a shared dispatcher, separate production and preview SDK gateways, a control Worker, and a workers.dev address for each configured target. It needs Workers for Platforms, R2, D1 and Workers access. It does not accept public signups or run build scripts.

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

Setup creates a separate R2 bucket for draft preview tickets. The dispatcher checks expiry on every preview request. R2 removes abandoned tickets under `draft-previews/` after one day. This rule leaves the build bucket untouched.

Setup generates credentials in `$STATE/credentials`. A grant change takes effect when you run setup again. A reader can list and retrieve builds, a builder can also upload, and a publisher can request publication through the operator. Activation requires the host's separate credential. Staff can use the staff API. The owner has all project permissions. The host operator controls the account and can act as any of these identities. Give other clients only their own token.

## Publish a reviewed build

Build the site in its own directory, without deployment credentials, using `pnpm build`. Transfer the file `.pakshi/builds/<build-id>` to the operator. Use a trusted channel and check the selected ID. The file contains source as well as executable code. Keep secrets out of source and public files.

```sh
pnpm --filter @repo/managed operator "$STATE" publish walks "$BUILD_FILE"
pnpm --filter @repo/managed operator "$STATE" publish walks "$PREVIOUS_BUILD_ID"
pnpm --filter @repo/managed operator "$STATE" pull walks "$BUILD_ID" "$NEW_DIRECTORY"
```

The first command stores the build in R2. The second rolls back by publishing an existing build ID. The last retrieves source without installing dependencies or executing site code. The operator uses the owner unless `PAKSHI_OPERATOR` selects a configured identity. Only the first deployment creates the Runtime. Keep the module configuration and provider settings fixed for site releases.

When a build enables Media, the first deployment creates a private R2 bucket for that project and environment. Only the Runtime gets the bucket binding. Keep public bucket access disabled. A site release or rollback retains the bucket and its files.

The site requires a private access credential. Use the returned `accessFile` value in the `X-Pakshi-Access` header on a POST to `/__pakshi/access` to start a browser session. The dispatcher removes that credential before calling the site. The staff URL and header file work separately. Use the [deployed release check](../journeys/README.md) to exercise both.

The operator retains previous scripts and builds. Budget for Workers, Workers for Platforms, D1, R2, and scheduled delivery checks while the host runs.

## Invite the first Studio owner

Use a fresh project for builds in format 2. Running setup updates the control Worker. Existing projects keep their original Runtime, which cannot add modules during a site release.

Run this command as the configured project owner.

```sh
pnpm --filter @repo/managed operator "$STATE" invite-owner walks lee@example.com
```

Send the link in `inviteFile` privately to the recipient. The command does not send email. The link works once and expires after 48 hours. Run the command again to replace a lost invitation before acceptance. After acceptance, the Studio owner manages the team in Studio.

Studio uses the control Worker's address and a separate D1 database for staff accounts. A staff member can use one sign-in across projects on this host. Each project and environment has its own grants. The operator roles in `host.json` give no browser access.
