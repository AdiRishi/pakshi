# Run a Pakshi Cloud installation

This guide is for the operator, who installs Pakshi Cloud from a trusted checkout of this repository. [Hosting and isolation](../../docs/operations/hosting.mdx#install-pakshi-cloud) explains what an installation consists of and who can read its secrets.

## Install or update

**You need Docker, and it has to be running,** because the installation builds the image of the container that deploys projects. You also need these things.

- A Cloudflare account with Workers for Platforms. Use one for Pakshi Cloud alone.
- A domain that serves nothing else, as a zone in that account.
- An Alchemy profile or a `CLOUDFLARE_API_TOKEN` for the account. The token needs permission to edit Workers, D1, R2, Queues, DNS records, Worker routes the Secrets Store and Containers.
- A second token, which the installation keeps. Pakshi Cloud deploys every project with it, so it must not expire. This link opens Cloudflare's form with its permissions chosen. It can edit Workers, D1, R2 and Queues, and nothing else.

  ```txt
  https://dash.cloudflare.com/?to=/:account/api-tokens&permissionGroupKeys=%5B%7B%22key%22%3A%22workers_scripts%22%2C%22type%22%3A%22edit%22%7D%2C%7B%22key%22%3A%22d1%22%2C%22type%22%3A%22edit%22%7D%2C%7B%22key%22%3A%22workers_r2%22%2C%22type%22%3A%22edit%22%7D%2C%7B%22key%22%3A%22queues%22%2C%22type%22%3A%22edit%22%7D%5D&name=Pakshi%20Cloud%20projects
  ```

Set the account, the pattern for the addresses of projects, and the second token. Then run the installation from the root of the repository.

```sh
export CLOUDFLARE_ACCOUNT_ID="<account-id>"
export SITE_ADDRESS="*.sites.example"
export PROJECTS_API_TOKEN="<second-token>"
pnpm install --frozen-lockfile
pnpm run deploy
```

Alchemy shows what it will create and asks before it starts. On the first run it also offers to install its own store in the account. That store keeps the record of the installation, so any operator can continue from another machine.

To update Pakshi Cloud, update the checkout and run the same command. Each project keeps its Runtime until its next deployment.

### Change the address pattern

**Don't change `SITE_ADDRESS` once projects are live.** Every old address stops at once. Each Runtime keeps its old address until the project is deployed again, and until then people may not be able to sign in there. If another Worker already has the new route, the update stops after it has removed the old one, and every project is offline.

### Replace a secret

Replace the operator's token when an operator leaves or when it may have leaked. First take away that person's access to the Cloudflare account. Then make Alchemy forget the token, and update the installation. That makes a new one.

```sh
pnpm --filter @repo/cloud-infra exec alchemy state delete Pakshi/prod/OperatorToken
pnpm run deploy
```

Do the same with `Pakshi/prod/StaffSecret` to replace the key that signs sessions. That signs everybody out of Pakshi Cloud and Studio. Passwords and CLI sessions stay valid.

**Never do this with `ProjectKey`.** Every project's deployment record is encrypted with a key that comes from it, so nobody could deploy any project again.

To replace the token that deploys projects, make a new one, run the installation with it, and then delete the old one in Cloudflare.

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

## Look into a deployment

People deploy their own projects with [`pakshi deploy`](../../docs/operations/releases.mdx#on-managed-hosting). You don't run it for them, and you never handle their builds or settings.

If the release service fails for a reason that a customer can't fix, their CLI shows an ID instead of the error. Find that ID in the Cloudflare dashboard, in the logs of the container application that belongs to the `Deployments` Worker. The entry can name resources of the installation, so don't pass it on as it is.

Every deployment installs the Runtime that came with the installation. To give a project a newer version of Pakshi, update the installation. The project gets it with its next deployment.

An update doesn't interrupt a deployment. A project's container keeps the old version until it stops, about a minute after its last command. The first deployment after an update can take 10 seconds longer, because Cloudflare has to fetch the new image.

Each new image stays in Cloudflare's registry, at about 245 MB for the first one. List them with `pnpm dlx wrangler containers images list`, and delete the old ones of `pakshi-releaseservice-…` with `images delete`.

Each project keeps all of its builds in R2, a bucket for its files and a deployment record in the D1 database `<installation>-<project>-deploy`. Budget for those, for the Workers, for the containers, and for a queue message for each project every minute. A container runs during a deployment and for about a minute afterwards.

## Reset a Studio password

Verify the person's identity privately. The command works for every account, also for one that has no project. A reset affects every project of that account, so only the operator can issue one.

```sh
pnpm operator reset-password lee@example.com
```

Share the link in `resetFile` only with that person. The link expires after 30 minutes. Changing the password cancels every other link. [Resetting the password](../../docs/capabilities/identity.mdx#reset-a-studio-password) ends everything that the old password opened. The person keeps their roles.

## Connect a production domain

Run these commands after the first deployment of the project.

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
