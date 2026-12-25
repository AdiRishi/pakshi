# Pakshi Cloud

Pakshi Cloud hosts sites for people without a Cloudflare account of their own. People use the Cloud site and the `pakshi` command. The rest of this folder runs their projects.

| Workspace        | One sentence                                                                        |
| ---------------- | ----------------------------------------------------------------------------------- |
| `cloud/site`     | Where people sign in, make projects and see them. It deploys them. A Pakshi site.   |
| `cloud/edge`     | The Worker between visitors and projects, and between the two Workers of a project. |
| `cloud/projects` | Brings a project in Cloudflare to what is wanted, and stores its builds.            |
| `cloud/contract` | What the `pakshi` command asks the Cloud site, and the rule for project names.      |
| `cloud/infra`    | The Alchemy stack: namespaces, edge, queue, KV, bucket and routes.                  |
| `cloud/proof`    | A site and a script that prove an installation on a real account.                   |

A project has the same two Workers as a site in its owner's account, with its own database and bucket, and with its own search database and index once its site has a search. What the Workers are bound to comes from `packages/deploy/src/site/versions/bindings.ts` for both kinds of hosting. A binding that the two make in different ways has to be given for both, or neither compiles. Its scripts have the project's name in four dispatch namespaces: the live site and Runtime, and a candidate of each that nobody visits. The data and the stored builds have the project's ID. An ID is random, so nobody gets it twice. A deleted project leaves its name behind as used, because jobs and runs of workflows that carry it can arrive for months.

## How the Cloud site works

**A project's record says what is wanted, and Cloudflare is the record of what is there.** `src/wanted.ts` writes a new wish into the record, with the ID of a new run. The workflow `bring-about` calls `converge` until both agree. It holds nothing itself, and it stops once the record names another run. The job `start-dead-runs-again` looks every minute for a project whose run has been silent for five minutes. A run that has to wait comes back after one minute, then after two, three, and four each time.

The record has two pairs of a build and a version of the Runtime. `wantedBuildId` and `wantedRuntime` are what visitors should get. `liveBuildId` and `liveRuntime` are what Cloudflare had online when it was asked last, and a suspension leaves them as they are. A run ends only when Cloudflare has what is wanted. After a refusal it asks Cloudflare what is online, writes that down, wants it again and goes on, because the site can be offline or a switch can have stopped halfway. Only if that is refused too, or nothing was ever online, does the run end there. If the site is then offline, the record has nothing live any more, and the operator sees the reason as `trouble`.

**Who may do what.** Each call in `cloud/contract` names the role that it needs, and a call that names none is for admins. `openProjectFor` in `src/people.ts` checks it for all calls and for the pages, and reads the memberships each time.

| Role       | May do                                                                                                                                                        |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Deploy key | Deploy one project, roll it back, and read its status                                                                                                         |
| Developer  | The same, import, back up, and see everything about the project                                                                                               |
| Admin      | The same, make and delete projects, change people, deploy keys, domains and secrets, restore and rewind the data, and make links to become an owner in Studio |

People are in an organization, or in one project of it. Whoever is in both has the higher role. One admin keeps the organization: its record points at their membership. Whoever leaves hands that over to another admin first, in one step with leaving, so there always is one, also when two leave at the same moment. If the keeper deletes their account, the organization goes with it. While a project or somebody else needs it, the database refuses, and the account page says what to do first. A deploy key ends with the admin role of whoever made it, because that person may have kept a copy.

**Domains.** The records in `domains` say which hostnames somebody wants, and how far each was when somebody looked last. The page and `pakshi domain add` look when somebody asks, and each look costs 4 to 7 requests. The job `look-at-main-domains` looks at each main domain once a day, three a minute, and that is enough for 4,320 projects. When a main domain has stopped working, the next one that works takes its place, or the address of the project, and the admins get an email. The project's record names the main one. When the main domain is removed, emails can lead to it for some seconds, until the run has told the Runtime.

**The data of a project.** An import, a backup and a restore go between the command and the project's Runtime. The Cloud site gives the command a key for that, which works for 15 minutes and only for that purpose. So somebody who may import can't make themselves an owner of Studio. Only the Cloud site reaches the database, with the platform's token: it exports it, takes the rows of a restore, and rewinds it. While `restoring` is set, the project has a Runtime that nobody else reaches, and nobody can deploy it, because half of the data would then be all of it. A rewind is a record in `rewinds`, and the project's record names the open one. The run does it before anything else. It interrupts the site, so one that fails after it began isn't tried again: the records are as before, and the page says why. Only one whose run died starts again.

A project that is deleted or suspended takes no import, backup, restore or rewind. A restore that was open goes on after the project comes back. So does a rewind, but one that had begun is finished first. An upgrade waits, and comes later.

**Deleting.** `dataGoesAt` in the project's record takes it offline at once. The job `delete-projects-for-good` starts a run when that time is over, and the record goes after everything in Cloudflare. If webhooks stay at a payment provider, whoever deleted the project gets an email that names them. The platform keeps the name, and the record is in Studio for 30 more days. A deleted project doesn't count for the limit of its organization.

**How `pakshi login` works.** The command keeps a secret and opens a page with its hash. The person lets the computer in there, and gets a code. The secret and the code together give a login. So a link that somebody sends to another person leads to a code that only that person sees. After five wrong codes, both are worthless. The site stores only hashes. A login ends after 30 days without use.

**What the operator does in Studio.** Under "People", they invite somebody, who gets an organization of their own when they open the site. Whoever was invited by a customer has "Guest" set there and gets none. If the operator takes that away, they get one the next time. Buttons on a project suspend it and end that, and one on an organization sets how many projects it can have. A project that the platform itself failed at is on Studio's first page, with the reason. Nobody can edit records there. How much each project is used isn't there: on 25 December 2026, Cloudflare's GraphQL counts (`workersInvocationsAdaptive`) still had every Worker of a dispatch namespace as `__unknown__`, 95 minutes after it was made.

## What the Cloud site calls

Everything goes through `openCloud` in `@repo/cloud-projects`. It returns promises, so that a site can use it without Effect. Open it once and keep it, because it remembers what is left of Cloudflare's limit.

```ts
const cloud = openCloud({ installation, account, token, masterSecret, bucketKeys });
```

`installation` is what the stack prints. `bucketKeys` are the keys from [Run an installation](#run-an-installation).

Every method gives one of these, except `publishRuntime`, which gives nothing. A method rejects if the platform itself fails.

| `status`  | What to do                                                        |
| --------- | ----------------------------------------------------------------- |
| `done`    | Nothing. What the method found is beside it.                      |
| `later`   | Ask for the same again in a minute, and count how often.          |
| `refused` | Show `reason` to whoever asked. Nothing has changed for visitors. |

One `later` means nothing, but `later` has no end: a project whose Runtime never answers gets it each time. Tell the operator after about ten minutes of it, with the last `reason`.

Everything that changes a project's scripts or domains holds the project while it works, and any other change gets `later`. So nobody who calls has to put a deployment, a secret and a domain in order. The one that holds it renews a small file in the bucket every 15 seconds. If its process dies, the next one goes on after a minute.

### Deploy, roll back, upgrade, take offline, delete

The project's record says what is wanted, and `converge` makes Cloudflare match it:

```ts
const outcome = await cloud.converge(project, { wanted, report });
```

- `wanted()` reads the record. It gives `{ state: "online", build, runtime, domain }`, `{ state: "restoring", build, runtime, backup }`, `{ state: "offline" }` or `{ state: "deleted" }`, or `null` when the record names another run. `converge` calls it before each step.
- An earlier `build` is a rollback, and a newer `runtime` is an upgrade. Both go through the same tests as a deployment.
- `domain` is one of the project's own domains, once visitors reach the site there, or `null`. Links in emails then lead to it. A domain that isn't connected to the project is `refused`.
- A build is `refused` until the secrets that its site needs are there. The reason names them. A site goes online without payment keys. After `setSecret` or `deleteSecret` for the `runtime`, call `converge` again. It tells the payment companies about the change, also about a new value of the same key.
- `restoring` makes the storage and a Runtime that visitors and staff don't reach, for a project that has no data yet. Then `fillDatabase` and the files can come, and `online` after them. `backup` is the ID of the backup. A project with other data is `refused`.
- `offline` keeps the data, the secrets and Studio. `deleted` deletes everything at once, also the webhooks at payment providers, so the record waits for its date before it asks for that.
- `report(step)` hears what happens next, in words for a person.

With `done` comes the `state`, and with that:

- `online`: `release` is the number that visitors get. `payments` has the companies with which nobody can pay yet, each with the names of the missing `keys`. `isEverywhere` is `false` if some visitors may still see for a minute that there is no site.
- `offline` and `restoring`: `release` is `null`.
- `deleted`: `release` is `null`. `webhooks` has those that stay at a payment provider, because the site had no working key any more. Whoever deletes the project has to delete them there by hand. It is `null` if the project's Runtime didn't answer, and then there may be some. Asking again later gives the same answer.

Any run can stop anywhere and start again, so one step of a `site.workflow` can call it, and a `site.job` can call it for a project that isn't where it should be.

### Uploads

```ts
const offer = await cloud.offerBuild(project, manifest);
```

1. The CLI makes the manifest and the files with `packBuild(await readBuild(folder))` from `@repo/deploy`.
2. `offerBuild` gives `build` and `missing`. Each missing file has a `url` and `headers`.
3. The CLI sends each missing file with `PUT`. The hash and the size are signed into the address. `converge` also checks the hash of each file that it reads, and refuses the build if one is wrong.
4. The CLI offers the build again. When nothing is missing, `build` can be wanted. The Cloud site then writes the build into its records, and `deploy` takes only what it finds there.

A build has at most 1,000 files, 10 MB in one file, 20 MB of code and 500 MB together. A project keeps the live build and the ten that were offered last, as long as they have less than 2 GB. `offerBuild` deletes the others, and `converge` refuses a build that is gone.

### Domains of customers

```ts
const { records } = await cloud.domainRecords(project, "www.example.com");
const outcome = await cloud.setDomain(project, "www.example.com");
```

The owner of the domain sets two records in their DNS:

| Type    | Name                      | Value                      | What it does                              |
| ------- | ------------------------- | -------------------------- | ----------------------------------------- |
| `TXT`   | `_pakshi.www.example.com` | `pakshi-project=...`       | Proves that the domain is theirs          |
| `CNAME` | `www.example.com`         | `<project>.<sites domain>` | Brings visitors, and gets the certificate |

Show the records first, and call `setDomain` once they are set. A resolver can remember for half an hour that a record wasn't there. `setDomain` brings the domain one step further each time. `state` is `unproven` until the `TXT` record is there, `waiting` until Cloudflare has the certificate, and then `ready`. `problem` has Cloudflare's own words, if it has any. `isRenewing` says that the hostname itself works and only its certificate is on its way, so a domain that was `ready` still shows the site. After `ready`, `wanted` can have the hostname as `domain`.

- The proof belongs to one project. Another project can't take over a domain whose owner left Pakshi Cloud and still points it here.
- `example.com` itself can't have a `CNAME` in most DNS. It needs a provider that can point it at another name, which is called `ALIAS`, `ANAME` or CNAME flattening.
- A project has at most 10 domains, and the first one after its first deployment.
- `removeDomain` takes effect at once. Links in emails lead to the domain until `converge` has run with another `domain`. Deleting a project removes its domains.
- This is [Cloudflare for SaaS](https://developers.cloudflare.com/cloudflare-for-platforms/cloudflare-for-saas/plans/). In December 2026 the zone's first 100 hostnames are free and each further one costs $0.10, up to 50,000. Wildcards need an Enterprise plan. Cloudflare stops looking for the `CNAME` after a week, and `setDomain` lets it look again.

### The rest

- `setSecret`, `listSecrets` and `deleteSecret`. A value is only in Cloudflare, and each upload keeps it. With a build, `listSecrets` also says in `missing` what that build needs.
- `linkForOwner` gives a link with which somebody becomes an owner in the project's Studio. `linkForAccount` gives one with which somebody signs in on the project's site without a code, as `pakshi sign-in` does.
- `findLive` gives `live`: the `build`, `runtime` and `release` that visitors get now, or `null` for a site that isn't online. Ask it after a refusal, because an earlier run can have switched visitors without anybody writing it down.
- `openDoor` gives the address of the project's Runtime, and the headers with which it takes orders for one purpose: `import`, `backup` or `restore`.
- `planBackup`, `listBackupFiles` and `exportDatabase` are the parts of a backup that need the project's D1 database, and `fillDatabase` is that part of a restore. `apps/cli/src/cloud` puts them together with the code that also works in an owner's account.
- `findMoment` finds the state of the database at a time, and `rewind` takes the project back there. Right before it begins, it tells `note` the state from before. Keep that: a second try after a crash needs it as `wayBack`.
- `planDeployment` says what a deployment would do.
- `listRuntimes` gives the versions that `publishRuntime` has stored.
- `isNameTaken` gives `isTaken`. It asks Cloudflare, also about deleted projects, after `refuseProjectName` from `@repo/cloud-contract` had no objection.
- `publishRuntime` stores a version of Pakshi's Runtime with Studio. No project gets it until its record says so.
- `reconcile(projects)` lists what Cloudflare and the bucket have without a project, what a project misses, and which project runs something else than is wanted. It changes nothing. Run it after the Cloud site was restored from a backup.

## What one project may use

All projects share the limits of one Cloudflare account, so the edge counts for each of them in one place. The numbers are in `cloud/edge/src/limits.ts`.

| What                | Limit                                           | Above it                                                     |
| ------------------- | ----------------------------------------------- | ------------------------------------------------------------ |
| Jobs                | 300 a minute                                    | The Runtime keeps them in its database and sends them later  |
| Jobs at work        | 50, of the 250 that Cloudflare runs for a queue | They come again after a minute, which isn't an attempt       |
| Time for one job    | 30 seconds                                      | It is stopped and comes again, and staff see it when it ends |
| Starts of workflows | 300 a minute                                    | `start` throws                                               |
| Open workflow runs  | 2,000                                           | `start` throws                                               |
| Emails              | `EMAILS_A_DAY`                                  | They come again, and staff read why                          |

A workflow that wakes up while its site is offline waits and goes on when the site is back. It ends once the project is deleted.

## What a call costs

Cloudflare's API takes 1,200 requests in five minutes, from all projects together. Above that it refuses everything for five minutes. So `openCloud` keeps the last 100 for others, and every call that needs one of them gets `later`. That protects the installation, but a customer who asks all the time can still use up what the others need. So the Cloud site limits what can be asked for one project or organization. The limits are where they are used, with `limitTo` in `cloud/site/src`.

| What                          | Limit                        |
| ----------------------------- | ---------------------------- |
| Deployments with rollbacks    | 3 a minute, and 30 an hour   |
| Offers of a build             | 120 an hour                  |
| Links for an owner            | 20 an hour                   |
| New projects, by organization | 20 an hour                   |
| Calls that change secrets     | 10 a minute, and 60 an hour  |
| Looks at the secrets          | 20 a minute, and 120 an hour |
| Changes and looks at domains  | 10 a minute, and 60 an hour  |
| Deleting and bringing back    | 10 an hour                   |
| Invitations, by organization  | 30 an hour                   |
| Dry runs of a deployment      | 5 a minute, and 60 an hour   |
| Keys for the Runtime, by kind | 5 a minute, and 60 an hour   |
| Links to sign in on the site  | 10 a minute, and 60 an hour  |
| Backups                       | 3 a minute, and 10 an hour   |
| Restores                      | 3 a minute, and 20 an hour   |
| Steps of a restore, with 2 MB | 40 a minute                  |
| Rewinds                       | 2 a minute, and 10 an hour   |

A run that the platform keeps failing at waits longer each time, up to four minutes.

| Call                                               | Requests                             |
| -------------------------------------------------- | ------------------------------------ |
| `converge` for a first deployment                  | 32, or 38 with search                |
| `converge` for another build                       | 23                                   |
| `converge` for another Runtime, or after a new key | about 30                             |
| `converge` with nothing to do                      | 9                                    |
| `converge` to make a project ready for a restore   | 15                                   |
| `converge` to take a site offline                  | 6                                    |
| `converge` to delete a project                     | about 20                             |
| `setSecret`, `deleteSecret`                        | 8                                    |
| `setDomain`                                        | 4 to 7                               |
| `removeDomain`                                     | 3                                    |
| `openDoor`, `linkForOwner`, `linkForAccount`       | 6                                    |
| `planBackup`, `planDeployment`                     | 8, 7                                 |
| `listBackupFiles`                                  | 7                                    |
| `exportDatabase`                                   | 7, and 1 a second until it is ready  |
| `fillDatabase`                                     | 2                                    |
| `findMoment`                                       | 6                                    |
| `rewind`                                           | 22                                   |
| `isNameTaken`, `findLive`                          | 4                                    |
| `listSecrets`                                      | 2                                    |
| `offerBuild`                                       | 0, or 4 to tidy up                   |
| `reconcile`                                        | 10, and more pages for many projects |
| `domainRecords`, `publishRuntime`                  | 0                                    |

Requests to R2's S3 API don't count. So a new Runtime reaches about 35 projects in five minutes.

## What a site knows about its visitor

|                    | In its owner's account   | On Pakshi Cloud                                        |
| ------------------ | ------------------------ | ------------------------------------------------------ |
| `CF-Connecting-IP` | The visitor's address    | The same                                               |
| `CF-IPCountry`     | The visitor's country    | The same. The edge sets it, whatever the visitor sends |
| `request.cf`       | City, time zone and more | Missing, because projects are kept apart               |

## How many projects fit

Cloudflare's limits for a paid account in December 2026 are 1,000,000 D1 databases, 1,000,000 buckets and 50,000 Vectorize indexes. A project has at most two databases, a bucket and an index, and all its Workers are in dispatch namespaces, which have no limit. The databases above 100,000 and the indexes above 50,000 cost $0.10 a month each. So every project has an index of its own, and no Worker is bound to another project's passages.

## Run an installation

`pnpm --filter @repo/cloud-infra run deploy --stage production` needs these variables: `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `CLOUD_NAME`, `SITES_DOMAIN`, `STUDIO_DOMAIN` and `EMAIL_ADDRESS`. `CLOUD_NAME` has at most 17 characters. If a domain is a subdomain, also `SITES_ZONE` or `STUDIO_ZONE`. The two domains must be different registrable domains, and each needs a certificate for `*.<domain>`. In production they also need two zones. Alchemy refuses to delete the namespaces, the bucket and the KV namespace of the stage `production`.

Then make the keys for R2's S3 API in Cloudflare's dashboard, under R2 and "Manage API tokens". Create an account API token with the permission "Object Read & Write", and only for the bucket `<CLOUD_NAME>-builds`. Its access key ID and its secret access key are `bucketKeys`. Cloudflare shows the secret once.

If `SITES_DOMAIN` is a zone of its own, customers can bring their own domains. First enable Cloudflare for SaaS there, under SSL/TLS and "Custom Hostnames", which asks for a way to pay. The stack then sets the fallback origin and a route `*/*` to the edge, so nothing else can be in that zone. The API token of the Cloud site needs "SSL and Certificates: Edit" for the zone.

A new installation starts its clock up to 15 minutes later, because Cloudflare takes that long for a new cron trigger.

## Put the Cloud site online

It is a site like any other, in its operator's own account. Its secrets have what it needs to reach the projects, which can be in another account.

1. Write `cloud/site/pakshi.json` with the account and the name, as [the guide for deploying](../docs/deploy.mdx) says. In the account of the projects, its name can't start with `CLOUD_NAME`, or `reconcile` takes its data for that of a project.
2. Set these secrets with `npx pakshi secret set <name>`. The first is what the stack printed, as JSON on one line.

| Secret                                   | Value                                                                                    |
| ---------------------------------------- | ---------------------------------------------------------------------------------------- |
| `INSTALLATION`                           | `Installation` in `cloud/projects/src/platform.ts`                                       |
| `CLOUDFLARE_ACCOUNT`, `CLOUDFLARE_TOKEN` | The account of the projects, and a token that may edit Workers, D1, R2, KV and Vectorize |
| `MASTER_SECRET`                          | 32 random bytes. Every project's own secrets follow from it, so it can never change      |
| `BUILDS_KEY_ID`, `BUILDS_KEY_SECRET`     | `bucketKeys` from above                                                                  |

3. Run `pnpm --filter @repo/cloud-site publish-runtime` with the same names as variables. It stores Pakshi's Runtime for the projects. The site gives the first version to everybody by itself.
4. Run `npx pakshi deploy`, and `npx pakshi domain add` for its domain. The command looks for it at `https://cloud.arishi.dev`, or where `PAKSHI_CLOUD` says.

## Give the projects a new version of Pakshi

1. Run `publish-runtime` again. A minute later, the version is in Studio under "Versions of the Runtime". No project has it yet.
2. Press "Try it on a project" for some projects. Each says under "Version that it has" that it worked, or under "Why it didn't work" why it kept the one before. Until step 3, it keeps the version that it tries.
3. Press "Give it to all projects". From then on, four projects at a time get it, and each new deployment brings it. That takes about 120 of Cloudflare's requests a minute, of the 240 that all projects share.

A project whose upgrade fails keeps the version before, and visitors notice nothing. Studio's first page shows each failure. After three, the version stops: the other projects keep what they have, also when somebody deploys. Then publish a version that is mended, or press "Give it to all projects" again to go on with the others. To go back, press it on an earlier version.

## Backups

**The projects.** The platform makes no backups of its own. D1 keeps each change of a project's database for 30 days, and `pakshi rewind` goes back to any minute of them. That is closer to a mistake than a nightly copy, costs nothing, and doesn't stop a site, which each export does. It doesn't help with three things:

- **A database that is deleted.** Its history goes with it. So a project must stay for some days after somebody deletes it.
- **Files.** R2 keeps no earlier versions. Pakshi never changes a file, and deletes one only a day after its last record is gone for good.
- **The loss of the whole Cloudflare account.** Then only copies outside of it help. Its customers can make them with `pakshi backup`, and should for what they can't lose.

**The Cloud site.** Make a backup of it every day, outside of its account, with `npx pakshi backup <folder>` in `cloud/site`. Keep `MASTER_SECRET` in another place. No backup has it, and without it everybody is signed out of all projects, and staff set up their authenticator apps again.

After a mistake in its records, use `npx pakshi rewind`. If the site or its database is gone, restore it:

1. Set the secrets of [Put the Cloud site online](#put-the-cloud-site-online) for the new name, with the same `MASTER_SECRET`.
2. Run `npx pakshi restore <folder>`, and move the domain.
3. Open "Compare with Cloudflare" in Studio, under "Reports". It changes nothing, and lists what the records and Cloudflare don't agree about since the backup:

| It says                                  | What happened, and what to do                                                                                                                                                                                                                                                                                                         |
| ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| No project has it                        | Somebody made the project after the backup, or it is left from one that was deleted. Its site goes on for visitors, but nobody can manage it. Nobody else can get its name. Look at the ID in the list before you delete anything.                                                                                                    |
| Missing in Cloudflare                    | Something was deleted or suspended after the backup. If it should be there, press "Make Cloudflare as the record says" on the project. That doesn't bring data back.                                                                                                                                                                  |
| Runs something else than its record says | Somebody deployed after the backup, or a project is online again that was suspended or deleted then. Press "Write down what visitors get" on the project, because the next change of a payment key would bring back the earlier release. End a suspension that is over, and press "Keep its data" on a project that was brought back. |

People sign in again, and connect their computers again with `pakshi login` if they did that after the backup. A project that was being deployed at the moment of the backup gets that build once more. No data is deleted by an old record: if the week of a deleted project is over and visitors still get its site, the project stays, and Studio's first page asks what to do.

To work on the site, `pnpm --filter @repo/cloud-site dev` needs the same names in `cloud/site/.dev.vars`. Its tests use a fake account instead, which `cloud/projects/tests/serve.ts` starts.

## Prove a change

1. Deploy a stage of your own with `CLOUD_NAME=pakshi-try-cloud`, `EMAILS_A_DAY=2`, and domains in `arishi.dev`.
2. Set `BUCKET_KEY_ID` and `BUCKET_KEY_SECRET` to keys for the bucket `pakshi-try-cloud-builds`. Without them, a Worker answers in place of R2's S3 API, and the scenario `uploads` says that it proves nothing about R2. With the keys it proves that a signed address takes one content only, and that the lease of a project and the claim on a domain have one winner.
3. Run `pnpm --filter @repo/cloud-proof prove`. Name a scenario to run only that one: `change`, `domain`, `edge`, `offline`, `parity`, `stop`, `uploads` or `worker`.
4. Delete the stage with `pnpm --filter @repo/cloud-infra run destroy --stage <name>`.

If the script stops halfway, `node cloud/proof/scripts/clean.ts` deletes its projects.

To prove the Cloud site too, publish the Runtime and put the site online as above, with names that start with `pakshi-try-`. Without keys for R2 or a certificate for the trial's domains, requests have to go through the Worker in `cloud/proof/driver/front.ts`. `passOnCode` in `cloud/projects/tests/pass-on.ts` makes the code for that. Put it in front of the site's built `index.js`, and load it into the command with `node --import`. The Worker needs a name in `arishi.dev`, because one Worker on `workers.dev` can't ask another one there.
