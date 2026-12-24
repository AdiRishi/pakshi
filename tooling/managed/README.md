# Run a Pakshi Cloud installation

This guide is for the operator, who installs Pakshi Cloud and deploys its projects from a trusted checkout of this repository. [Hosting and isolation](../../docs/operations/hosting.mdx#install-pakshi-cloud) explains what an installation consists of and who can read its secrets.

## Install or update

You need these things.

- A Cloudflare account with Workers for Platforms. Use one for Pakshi Cloud alone.
- A domain that serves nothing else, as a zone in that account.
- An Alchemy profile or a `CLOUDFLARE_API_TOKEN` for the account. The token needs permission to edit Workers, D1, R2, Queues, DNS records, Worker routes and the Secrets Store.

Set the account, and the pattern for the addresses of projects. Then run the installation from the root of the repository.

```sh
export CLOUDFLARE_ACCOUNT_ID="<account-id>"
export SITE_ADDRESS="*.sites.example"
pnpm install --frozen-lockfile
pnpm run deploy
```

Alchemy shows what it will create and asks before it starts. On the first run it also offers to install its own store in the account. That store keeps the record of the installation, so any operator can continue from another machine.

To update Pakshi Cloud, update the checkout and run the same command. The projects keep their Runtimes until you publish them again.

### Change the address pattern

**Don't change `SITE_ADDRESS` once projects are live.** Every old address stops at once. Each Runtime keeps its old address until you publish the project again, and until then people may not be able to sign in there. If another Worker already has the new route, the update stops after it has removed the old one, and every project is offline.

### Replace a secret

Replace the operator's token when an operator leaves or when it may have leaked. First take away that person's access to the Cloudflare account. Then make Alchemy forget the token, and update the installation. That makes a new one.

```sh
pnpm --filter @repo/cloud-infra exec alchemy state delete Pakshi/prod/OperatorToken
pnpm run deploy
```

Do the same with `Pakshi/prod/StaffSecret` to replace the key that signs sessions. That signs everybody out of Pakshi Cloud and Studio. Passwords and CLI sessions stay valid.

**Never do this with `ProjectKey`.** Every project's deployment record is encrypted with a key that comes from it, so nobody could publish any project again.

## Invite the first person

```sh
pnpm exec turbo run compile --filter=@repo/managed...
pnpm operator invite lee@example.com
```

Send the link in `inviteFile` privately to that person. They make an account and sign in with the CLI. `PAKSHI_CLOUD_ORIGIN` is the `url` that the installation printed.

```sh
export PAKSHI_CLOUD_ORIGIN="<url>"
pnpm exec pakshi login
pnpm exec pakshi projects create walks
```

The last command prints the address of the site and of its Studio. The person can now [invite others](../../docs/capabilities/identity.mdx#invite-somebody) without your help.

## Publish a reviewed build

Build the site in its own directory, without deployment credentials, using `pnpm build`. Transfer the file `.pakshi/builds/<build-id>` to the operator. Use a trusted channel and check the selected ID. The file contains source as well as executable code. Keep secrets out of source and public files.

Write the provider settings into a private file, one `NAME=value` on each line, and name it with `--settings`. The operator never takes settings from the shell, which could hold another customer's keys. The project's deployment record [keeps them](../../docs/operations/releases.mdx#change-provider-settings-and-secrets), so a later command only needs the ones that change. Use a separate file for each project. Keep settings out of the build, the command line and logs.

| Enabled capability | Settings                                                                                                                                                                                      |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Email              | Set `PAKSHI_EMAIL_FROM` to an address of a domain that is set up in Cloudflare Email Service.                                                                                                 |
| Form email         | For `notify: "duty"`, set `PAKSHI_FORMS_DUTY_EMAIL` to the address that receives notifications.                                                                                               |
| Form webhooks      | For `webhook: "crm"`, supply the public HTTPS endpoint in `PAKSHI_FORMS_CRM_URL` and the [signing key](../../docs/capabilities/forms.mdx#send-a-signed-webhook) in `PAKSHI_FORMS_CRM_SECRET`. |

If the site [declares settings of its own](../../docs/operations/hosting.mdx#secrets-for-a-teams-own-integrations), also set each `PAKSHI_SITE_*` name that the operator asks for. These are needed in every mode, so give a test site values of its own. To change a value, set the new one and publish the same build file again.

Add `--simulate-email` to test without sending email or contacting a webhook. The operator ignores production provider credentials then. A project that was published once as a simulation stays one. Staff with the `email.test` permission, such as the Studio's owner, can read the simulated email and sign-in codes.

```sh
pnpm operator publish walks "$BUILD_FILE" --settings "$SETTINGS_FILE"
pnpm operator rollback walks
pnpm operator pull walks "$BUILD_ID" "$NEW_DIRECTORY"
```

The first command deploys the build with the [shared release procedure](../../docs/operations/releases.mdx#on-managed-hosting) and stores it in R2. The second deploys the build before the live one again. Add a build ID to choose an earlier one. The last retrieves source without installing dependencies or executing site code.

A release can add and remove Pakshi's own modules. To allow another module, list it in `~/.pakshi/operator/<installation>/modules.json`, which maps each module ID to a trusted file. Review its code first, because it runs beside the project's data.

The project must exist. Somebody creates it with `pakshi projects create`.

Every deployment uploads the Runtime from this checkout. To update Pakshi for a project, update the checkout, update the installation and publish the project's build again.

The first deployment creates a private R2 bucket for the project's files. Only the Runtime gets the bucket binding. Keep public bucket access disabled. A release or rollback keeps the bucket and its files.

**The site is public as soon as the first deployment finishes.** The command also prints the `webhooks` address. Give a payment provider `<webhooks>payments/<provider>`.

The operator keeps every build, and deletes the Workers of the release before the live one. Budget for Workers, Workers for Platforms, D1, R2, and a queue message for each project every minute while the host runs.

### Recover an interrupted release

Run the same command again. Visitors can use the live site in the meantime. If the release changes the site's configuration, Studio, jobs and webhooks can pause until a deployment finishes. Providers send a webhook again later, and jobs wait.

Each project has a deployment record in a D1 database, `<installation>-<project>-deploy`. The operator encrypts it with a key that comes from the installation's own.

## Reset a Studio password

Verify the member's identity and staff email privately. Select a project where they are a current member. A reset affects every project of that account, so only the operator can issue one.

```sh
pnpm operator reset-password walks lee@example.com
```

Share the link in `resetFile` only with that person. The link expires after 30 minutes. Changing the password cancels every other link. [Resetting the password](../../docs/capabilities/identity.mdx#reset-a-studio-password) ends the member's Studio sessions and preserves their grants.

## Connect a production domain

Run these commands after publishing the project.

Choose a new subdomain such as `walks.example.com`. The project's own address keeps working. Use credentials that can read Workers, zones, Worker routes and DNS records, and manage the selected type of domain.

### Start an attachment

Pick one of these configurations.

- For an unused subdomain in the host's Cloudflare account, set `ZONE_ID` to its active zone. Check for conflicting DNS records, wildcard records, or Worker routes before you start.

  ```sh
  pnpm operator domain walks attach walks.example.com --zone-id "$ZONE_ID"
  ```

- For an external domain, use a dedicated Cloudflare for SaaS zone in the host account. Set `SAAS_ZONE_ID` to the provider zone ID. Set `CNAME_TARGET` to the proxied hostname for its active fallback origin. The zone must already have a `*/*` route to this installation's dispatcher. The operator checks the origin and route and leaves both unchanged.

  ```sh
  pnpm operator domain walks attach walks.example.com --zone-id "$SAAS_ZONE_ID" --cname "$CNAME_TARGET"
  ```

### Prove ownership and activate

1. Publish the TXT record in the `ownership-required` response at the customer's DNS provider. Use the exact name and value.
2. Run `verify` to check the TXT record and request the Cloudflare binding.

   ```sh
   pnpm operator domain walks verify walks.example.com
   ```

3. For SaaS, publish the CNAME and any additional TXT records in the response. Keep the ownership record in place.
4. Repeat `verify` until it reports `active`. Only `verify` activates routing. To check DNS and certificate status without activating, run `pnpm operator domain walks status walks.example.com`.

To connect an alias, repeat the steps for a second hostname and add `--primary walks.example.com` to its `attach` command. An alias redirects every request to the verified primary.

Give the operator permission to query and write the project's D1 database. It records the active primary there as one of the site's addresses. Aliases cannot handle sign-in. If D1 fails after routing starts, repeat `verify` or `status` to restore sign-in.

### Disconnect or move a hostname

Disconnect aliases before you disconnect their primary.

```sh
pnpm operator domain walks detach walks.example.com
```

Detach revokes site sign-in and routing before removing the Cloudflare binding. If removal fails, repeat the command on the same machine. Remove any DNS records you created for that attachment. A new attachment requires a new TXT value, even for a hostname the project previously used.

**Keep the hostname for seven days after you detach it.** Don't let its registration lapse and don't give it to anyone else before then. A visitor's sign-in lasts that long, and their browser still sends it to the old hostname. A new owner could use it on your main address.

Keep `~/.pakshi/operator/<installation>/operator.sqlite`. It stores each ownership challenge and provider ID. If Cloudflare created a binding but the operator lost the response before saving the ID, inspect the binding in Cloudflare. The operator refuses to adopt or delete an unrecorded binding.

The dispatcher reads one R2 registry per installation on each custom hostname request. Concurrent edits use conditional writes. If a claim changes during an operation, check its status before retrying. Keep edits on the same operator machine.

A visitor's browser keeps its cookies, service workers and cached pages when a hostname moves to another project, as it does on any host. Review them before you reassign a hostname.

## Inspect or back up a project

To check a form submission, append its receipt to the first command. Schedule backups for a quiet period because the export can block D1 queries.

```sh
pnpm operator inspect walks
pnpm operator backup walks "$ARCHIVE"
```

Use `pnpm exec pakshi restore "$ARCHIVE" "$INSPECTION_DIRECTORY"` in a site checkout to verify a trusted backup. The [recovery guide](../../docs/operations/recovery.mdx) covers private storage, evidence tables and the limits of a local restore.
