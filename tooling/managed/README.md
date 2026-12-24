# Run a Pakshi Cloud installation

This guide is for the operator, who installs Pakshi Cloud from a trusted checkout of this repository.

## Install or update

**You need Docker, and it has to be running,** because the installation builds the image of the container that deploys projects. You also need these things.

- A Cloudflare account with Workers for Platforms. Use one for Pakshi Cloud alone.
- A domain that serves nothing else, as a zone in that account.
- An Alchemy profile or a `CLOUDFLARE_API_TOKEN` for the account. The token needs permission to edit Workers, D1, R2, Queues, DNS records, Worker routes, certificates, the Secrets Store and Containers.
- A second token, which the installation keeps. Pakshi Cloud deploys every project with it, so it must not expire. This link opens Cloudflare's form with its permissions chosen. It can edit Workers, D1, R2 and Queues. For customers' domains, it can also read zones and edit certificates, which include Cloudflare's custom hostnames. In the form, limit those two to the installation's zone.

  ```txt
  https://dash.cloudflare.com/?to=/:account/api-tokens&permissionGroupKeys=%5B%7B%22key%22%3A%22workers_scripts%22%2C%22type%22%3A%22edit%22%7D%2C%7B%22key%22%3A%22d1%22%2C%22type%22%3A%22edit%22%7D%2C%7B%22key%22%3A%22workers_r2%22%2C%22type%22%3A%22edit%22%7D%2C%7B%22key%22%3A%22queues%22%2C%22type%22%3A%22edit%22%7D%2C%7B%22key%22%3A%22zone%22%2C%22type%22%3A%22read%22%7D%2C%7B%22key%22%3A%22ssl_and_certificates%22%2C%22type%22%3A%22edit%22%7D%5D&name=Pakshi%20Cloud%20projects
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

The last command prints the address of the site and of its Studio. The person can now invite others without your help.

## Work on a project

This is what the people you invite do. They need no Cloudflare account, and every command works in the site's folder.

| To                              | Run                                                                                |
| ------------------------------- | ---------------------------------------------------------------------------------- |
| Link the folder and deploy      | `pakshi login --project walks`, `pakshi projects link walks`, then `pakshi deploy` |
| Go back to the last version     | `pakshi rollback`                                                                  |
| See what needs attention        | `pakshi status`                                                                    |
| Get the source of the live site | `pakshi pull walks`                                                                |
| Invite a developer              | `pakshi projects invite lee@example.com --role publisher`                          |
| Save everything                 | `pakshi backup ../walks-backup`                                                    |
| Delete the project for good     | `pakshi destroy --confirm walks`                                                   |

Staff are invited under **Team** in Studio. An invitation is a link in a private file. It works once, for 48 hours, and only for that address.

Domains, backups and deleting need the permission `manage`. A login only gets it if the person ticks it on the approval page.

**To connect a domain,** run `pakshi domain attach www.example.com`. It prints a CNAME and a TXT record. Set both where the domain is managed, and run the command again until it no longer says `pending`. If the domain still shows another site, set the CNAME last. A root domain such as `example.com` only works if its DNS provider can point it at another name. After `domain detach`, nobody else should get the domain for seven days, because visitors' browsers can still send their sign-in to it.

**Deleting can't be undone.** The site is offline within seconds, and the rest finishes by itself. Nobody can use the name again. You could still bring the database back at Cloudflare for seven days, but not the files.

## Look into a deployment

People deploy their own projects with `pakshi deploy`. You don't run it for them, and you never handle their builds or settings.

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

Share the link in `resetFile` only with that person. The link expires after 30 minutes. Changing the password cancels every other link. Resetting the password ends everything that the old password opened. The person keeps their roles.

## Detach a customer's domain

A project's admins connect and detach its domains themselves. If none of them is left, do it for them. Check first that the person who asks controls the domain.

```sh
pnpm operator domain walks detach www.club.example
```

If that's the main address of the site, choose the project's own address first, such as `pnpm operator domain walks main walks.sites.example`.

## Delete an abandoned project

A project's admins [delete it themselves](#work-on-a-project). If all of them are gone, you can do it. Deleting can't be undone. If you can still reach one of its people, [reset their password](#reset-a-studio-password) first, so that they can make a backup.

```sh
pnpm operator delete-project walks --confirm walks
```

Use the same command if a customer's deletion keeps failing. It shows you the error that the customer only sees as an ID. The release service also tries again by itself, at first after a minute and later once an hour.

## Uninstall

This deletes every project for good. Tell the customers first, and have them back up what they still need. `<installation>` stands for the `name` that the installation printed, such as `cloud-768727`.

1. **Take off the protection.** In `infra/src/cloud.ts`, change `Alchemy.RemovalPolicy.protect(isShared)` to `Alchemy.RemovalPolicy.destroy()`, and run `pnpm run deploy`. Until then, Alchemy refuses to delete what the projects can't lose.
2. **Empty the two shared buckets** in the Cloudflare dashboard. The installation printed their names as `releases` and `workflowCode`. Cloudflare doesn't delete a bucket that has files.
3. **Delete the customers' domains.** In the dashboard, open the installation's zone, then **SSL/TLS** and **Custom Hostnames**, and delete each one. Alchemy doesn't know about them.
4. **Delete the installation:**

   ```sh
   pnpm --filter @repo/cloud-infra exec alchemy destroy --stage prod
   ```

5. **Delete what belongs to the projects.** Alchemy doesn't know about that either. In the dashboard, delete the queues, D1 databases and R2 buckets whose names start with `<installation>-`. Empty each bucket first. Do this after step 4, because Cloudflare keeps a queue while a Runtime uses it.
6. **Delete the container's images,** all of `pakshi-releaseservice-…` with the commands for [old images](#look-into-a-deployment).
7. **Delete the second token,** `PROJECTS_API_TOKEN`, and `~/.pakshi/cloud` on every operator's computer.
8. **Delete Alchemy's store,** the Worker `alchemy-state-store` in your account, but only if nothing else uses it. It holds the records of everything that anybody has deployed to this account with Alchemy's store.

   ```sh
   pnpm --filter @repo/cloud-infra exec alchemy state teardown
   ```
