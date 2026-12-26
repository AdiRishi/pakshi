# Pakshi Cloud

Pakshi Cloud hosts the sites of one organization, for its own teams. People use the Cloud site and the `pakshi` command. The rest of this folder runs their projects.

| Workspace        | One sentence                                                                        |
| ---------------- | ----------------------------------------------------------------------------------- |
| `cloud/site`     | Where people sign in, make projects and see them. It deploys them. A Pakshi site.   |
| `cloud/edge`     | The Worker between visitors and projects, and between the two Workers of a project. |
| `cloud/projects` | Brings a project in Cloudflare to what is wanted, and stores its builds and source. |
| `cloud/engine`   | The Worker that has the Cloudflare token and runs `cloud/projects`.                 |
| `cloud/contract` | What the `pakshi` command asks the Cloud site, and the rule for project names.      |
| `cloud/infra`    | The Alchemy stack: namespaces, edge, engine, KV, bucket and routes.                 |
| `cloud/proof`    | A site and a script that prove an installation on a real account.                   |

A project has the same two Workers as a site in its owner's account, with its own bucket, and with an index once its site has a search. Its database is in the object of its Runtime's script, as [for every site](../README.md#how-a-site-runs). What the Workers are bound to comes from `packages/deploy/src/site/versions/bindings.ts` for both kinds of hosting. A binding that the two make in different ways has to be given for both, or neither compiles. Its three scripts are each in a dispatch namespace of its own: the live site, a candidate of the site that nobody visits, and the Runtime. They have the names of the installation and the project, as `scriptNames` in `cloud/edge/src/names.ts` puts them together. Cloudflare keeps databases, logs and counts by the name of a script, for a whole account. A new version of the Runtime is tested inside the Runtime's own script, because no other script can open the database. The bucket and the stored builds have the project's ID. An ID is random, so nobody gets it twice. A deleted project leaves its name behind as used, because jobs and runs of workflows that carry it can arrive for months.

## How the Cloud site works

| Folder in `cloud/site/src` | What it has                                                                                                                          |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `projects`                 | A project's record, and the run that brings the project to it. Domains, secrets, previews, the source, moving to a team and deletion |
| `data`                     | Doors, backups, restores and rewinds                                                                                                 |
| `people`                   | People, teams and roles, and removing somebody everywhere                                                                            |
| `deeds`                    | Who did what                                                                                                                         |
| `command`                  | What answers `pakshi`: its calls, logins and deploy keys                                                                             |
| `installation`             | Versions of the Runtime, and what an administrator does after a restore                                                              |
| `handlers`                 | Jobs and workflows, which call the others                                                                                            |
| `pages`                    | What each page asks and does, and who may do it                                                                                      |
| `screens`                  | What each page shows, with its words in English and French beside it                                                                 |
| `blocks`                   | Pakshi's blocks for signing in and for the account, with the looks of `packages/ui`                                                  |

**A project's record says what is wanted, and Cloudflare is the record of what is there.** `src/projects/wanted.ts` writes a new wish into the record, with the ID of a new run. The workflow `bring-about` calls `converge` until both agree. It holds nothing itself, and it stops once the record names another run. The job `start-dead-runs-again` looks every minute for a project whose run has been silent for five minutes. A run that has to wait comes back after ten seconds three times, and then after four minutes each time. The upgrade of a project, for which nobody waits, comes back after one minute, then two, three, and four.

**A record that is older than Cloudflare changes nothing.** After a restore of the Cloud site from a backup, its records don't know what happened since. So each project's site carries its last release and, if somebody deleted the project, the time when its data goes. The record has the same: `newestRelease` is written before visitors get a release, and `dataGoesAt` goes to Cloudflare with the first run after it. If Cloudflare has a higher release or another time, `converge` answers `outdated`, and the run ends with `trouble` for an administrator. A rewind is remembered in the bucket under its ID, so an old record never does it a second time.

The record has two pairs of a build and a version of the Runtime. `wantedBuildId` and `wantedRuntime` are what visitors should get. `liveBuildId` and `liveRuntime` are what Cloudflare had online when it was asked last, and they stay when somebody takes the site offline. A run ends only when Cloudflare has what is wanted. After a refusal it asks Cloudflare what is online, writes that down, wants it again and goes on, because the site can be offline or a switch can have stopped halfway. Only if that is refused too, or nothing was ever online, does the run end there. If the site is then offline, the record has nothing live any more, and an administrator sees the reason as `trouble`.

**Who may do what.** Each call in `cloud/contract` names the role that it needs, and a call that names none is for leads. `openProjectFor` in `src/people/people.ts` checks it for all calls and for the pages, and reads the account and its roles each time.

| Role          | May do                                                                                                                                                                                                        |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Deploy key    | Deploy one project, which saves its source, make its preview, roll it back, and read its status                                                                                                               |
| Developer     | The same, get its source, change secrets, import, sign in as a visitor, and see everything about the project                                                                                                  |
| Lead          | The same, make and delete projects, change domains, deploy keys and the people of the team, back up, restore and rewind the data, make links to become an owner in Studio, and move a project to another team |
| Administrator | The same in every team, and invite people from outside, make teams, and remove somebody                                                                                                                       |

One installation is one organization. `src/organization.ts` has its name, the domains whose people can sign in, and the address of its emails. A project belongs to a team, and a person can be in several. The first team is made with the installation. As long as it is the only one, whoever comes for the first time gets into it. Later, they are in no team, and a lead or an administrator adds them. A lead can only add somebody with an address of the organization, or whom an administrator has invited.

The secret `ADMINISTRATOR` names the first administrator. `src/people/beginning.ts` gives the role once for each address, so another address in the secret is the way back in, also if somebody has blocked the last administrator in the website's own Studio. Nobody can remove themselves or end their own role as an administrator, so there always is one, also when two remove each other at the same moment.

A change is saved in one batch with `onlyWith`, which holds only while whoever asked still has the role. Somebody can be removed in the moment between the question and the write, and then the batch is refused. What is made outside of our records, such as a key or a link, goes through `handOut`, which looks at the role once more before anybody gets it. A deploy key ends with the lead role of whoever made it, because that person may have kept a copy.

**Removing somebody.** `src/people/removal.ts` takes their roles away in one batch, with a record in `removals` that says what is still to do. `finishRemoval` goes through it. The request calls it, so most is done when the page answers. The workflow `clear-studios` and the job `clear-studios-again` call the same function, so a removal that stops at any point goes on. The page names what is open, and the button does everything once more.

1. `blockedAt`: their account is blocked. That ends their sessions and keeps them out, although the site is open to their address. It is this one account, and others with the same mailbox go on. The page names those. The account stays, so releases keep the name of who made them. The answer has all of their addresses. Studios are asked only after that, so that none is asked with half of the list.
2. `stoppedAt`: what they began and isn't online is stopped, with a rewind that hasn't begun, and the previews of their teams end, because the code can be theirs and reads live data. For an administrator, `isEverywhere` says that it is the previews of all teams. `wantedBy` in a project's record is who began what it wants. `converge` looks at it before each step too, so a build of somebody who was removed doesn't go online before the job comes.
3. The workflow asks the engine for each project, with `removePeople` in `cloud/projects`. It ends the keys to the Runtime that they have got, and the Runtime takes them off the staff, with the links to Studio that they asked for. It asks all projects, because a Studio has accounts of which the Cloud site doesn't know.
4. `staffCheckedAt` in the project's record says until which `blockedAt` that is done. A rewind and a restore set it back, also a restore that a deployment cuts short, because the earlier records can have the person on the staff again. Until they are over, the page calls the project open.

Somebody can erase a blocked account in the website's own Studio. If the person then comes back, `arrive` finds the mailbox in `removals` and removes them again. An invitation goes to the address that the administrator typed. It ends the removal if that is the present address of whoever was removed. Otherwise somebody else has the address now, `giveAway` takes it off the removal, and the removed person stays out.

`needsOwner` says that nobody is an owner of a Studio: after the first deployment, or if somebody was the only one. A lead makes a link, and `src/people/owners.ts` asks the Studio every two minutes whether somebody has opened it.

**Who did what.** `src/deeds` writes a line for each change that matters. For a change of our records, `noteIn` puts the line into the same batch. For something outside, `noted` writes the line first and says "Began to". Once it is done, the line says so, and it goes if nothing happened. After a crash it keeps saying "Began to", because nobody knows more. For a deployment, a rollback, a restore and a rewind, the run says in the same line how it ended, and one that takes its place ends the line before. So a line is never false, and there is no change without one.

**Moving to another team.** `src/projects/transfer.ts` changes the team in the project's record. Whoever leads both teams does it at once. Otherwise the record names the other team and who asked, and a lead there accepts it. That ends with the lead role of whoever asked. Only records change. Everything in Cloudflare has the project's ID or name, so a site that sells moves in the same way as an empty one. The deploy keys and the preview end, and the leads of both teams get an email.

**Previews.** The project's record has one preview: its address, its build and when it ends. `src/projects/previews.ts` writes it while the platform holds the project, so the page always shows what is there. The job `end-old-previews` looks every five minutes for those whose time is over. Taking the site offline and deleting it only set the time to now, because the preview ends with that as well. A rewind ends it too, because its definition may not fit the earlier records. So does a new version of the Runtime that can't work with its build. A preview takes a release number and never raises `newestRelease`, because visitors don't get it.

`dropPreview` and `closePreviews` end it for whoever loses a project: somebody who leaves the team or is removed, a team that gives the project away, and a deploy key that ends. They can't be refused, and the job does later what doesn't work at once.

**Domains.** The records in `domains` say which hostnames somebody wants, and how far each was when somebody looked last. The page and `pakshi domain add` look when somebody asks, and each look costs 4 to 7 requests. The job `look-at-main-domains` looks at each main domain once a day, three a minute, and that is enough for 4,320 projects. When a main domain has stopped working, the next one that works takes its place, or the address of the project, and the leads get an email. The project's record names the main one. When the main domain is removed, emails can lead to it for some seconds, until the run has told the Runtime.

**The data of a project.** An import, a backup and a restore go between the command and the project's Runtime. The Cloud site opens a door to it: an address and a key, which works for 15 minutes and only for that purpose. For each key, the platform leaves an empty file in the project's folder of the bucket with all builds, named after the key's hash. The Runtime asks the edge's `Deployers` whether it is there. A file in the project's own bucket or a row in its database would prove nothing, because a lead writes there during a restore. So somebody who may import can't make themselves an owner of Studio.

Nobody reaches the database but the project's Runtime. The platform's token can delete it, with the script, and ask Cloudflare for a copy of it. A backup takes that copy through the Cloud site, because the command has no token. The copy has the sign-ins of staff and the key with which the site signs sessions, so only leads get one. The command takes the key out before it saves the backup. The key for a restore runs any SQL, so the Cloud site gives it only while the project is being restored. A lead can then write anything into the project's own database, also a trigger that stays there, and the key still works for some minutes after the end. That gives them nothing that they don't have: they can become an owner of Studio, and deploy code that reads and changes all of the data. It never reaches another project.

While `restoring` is set, the project has a Runtime and no site. From the first row of the backup until the last one, that Runtime answers only the restore, and nobody can sign in to Studio. A deployment ends `restoring`. If some of the backup is in the database by then, the Runtime refuses to prepare the release, because the site would go online with half of the data. The restore can still go on afterwards.

**Where the data is.** Whoever makes a project says where most of its visitors are, and the page suggests the place where they are themselves. `converge` gives the place to the Runtime, and Cloudflare makes the object near there. Only the first request to an object counts, so `visitors` in the project's record never changes. To move a project, somebody makes another one for the new place and restores a backup there.

A rewind is a record in `rewinds`, and the project's record names the open one. The run does it before anything else. If it fails after it began, today's records have to come back first. Until they are back, the rewind stays open, and the page doesn't say how it ended.

A project that is deleted or offline takes no import, backup, restore or rewind. A restore that was open goes on after the project comes back. So does a rewind, but one that had begun is finished first. An upgrade waits, and comes later.

**Deleting.** `dataGoesAt` in the project's record takes it offline at once. The job `delete-projects-for-good` starts a run when that time is over, and the record goes after everything in Cloudflare. If webhooks stay at a payment provider, whoever deleted the project gets an email that names them. The platform keeps the name.

**How `pakshi login` works.** The command keeps a secret and opens a page with its hash. The person lets the computer in there, and gets a code. The secret and the code together give a login. So a link that somebody sends to another person leads to a code that only that person sees. After five wrong codes, both are worthless. The site stores only hashes. A login ends after 30 days without use.

**The source.** Each project has a Git repository in [Cloudflare Artifacts](https://developers.cloudflare.com/artifacts/), with the project's ID as its name. Those of one installation are in the namespace `CLOUD_NAME`, which Cloudflare makes with the first of them. `pakshi deploy` makes a commit of the folder and pushes it, and the build in our records names the commit. A build keeps the first commit that was saved for it, so a later deployment can't give the live release another source. The branch is only the way there, because whoever can save can also replace it. If the source can't be saved, the site goes online all the same.

`git` never gets a token of Artifacts, because one that can write can also read. It asks the Cloud site, with the login or the deploy key of the command, and the Cloud site passes that on. A push and a clone have addresses of their own, so the role of each is where that of every other call is. A push can only save one commit in `main`: the Cloud site reads the first lines of it, which say in plain text what it changes, and passes on the rest as it comes. The command gets the text of the newest commit, and not its files, so a deploy key can save a source after one that it can't read.

A repository can have 1 GB. Whoever can save can fill it, with 300 requests of `git` an hour. Nothing is saved for that project then, and its site goes on. Only whoever runs the installation can help: delete the repository in Cloudflare, and the next deployment makes a new one without the earlier sources. What never leaves a computer is in `apps/cli/src/cloud/source/stays-here.ts`.

**Releases.** `src/projects/releases.ts` writes a line each time visitors get another build, with who put it online and which files are different. These lines have their own numbers, one after the other, and `pakshi rollback 12` means them. The platform's numbers also count previews, secrets and new versions of the Runtime, so nobody sees them.

**What an administrator does.** They open every site as a lead of its team does, and they alone have the pages "Installation" and "Who did what". A site that the platform itself failed at is first in the list, with the reason. So is one whose record and Cloudflare say different things, which a job looks for each night. Only such a site has the buttons that mend it, on its own page. Studio of the Cloud site is for its emails and jobs, and nobody can edit a project there. How much each project is used isn't there: on 25 December 2026, Cloudflare's GraphQL counts (`workersInvocationsAdaptive`) still had every Worker of a dispatch namespace as `__unknown__`, 95 minutes after it was made.

## The engine

The Cloud site still runs `cloud/projects` in its own Worker, with the token in its secrets. The engine runs the same library beside it, and the Cloud site is going to ask that through a binding. Both can work at the same time, because both hold a project with the same lease in the same bucket.

The engine has no address. It reaches the bucket and the directory of the edge through bindings, and Cloudflare's API with the token `ENGINE_TOKEN`. It brings Pakshi's Runtime along as its own files, and stores it for the projects once somebody asks which versions there are. So an update of the installation is one deployment of the engine.

It knows no people, and believes the Cloud site about who may do what. If somebody takes the Cloud site over:

- **They could** do to every project what a lead can: deploy, delete, change secrets and domains, and get a way into its data and its Studio.
- **They couldn't** read the token, so they couldn't go on without the engine once it is cut off.
- **They couldn't** reach anything else in the account. The engine takes a project, a build or a domain, and never a script, a path or a query for Cloudflare.
- **They couldn't** give a site a binding of their choice. The engine makes those from its own list and refuses a build that names one.

## What the Cloud site calls

Everything goes through `openCloud` in `@repo/cloud-projects`. It returns promises, so that a site can use it without Effect. Open it once and keep it, because it remembers what is left of Cloudflare's limit.

```ts
const cloud = openCloud({ installation, account, token, bucketKeys });
```

`installation` is what the stack prints. `bucketKeys` are the keys from [Run an installation](#run-an-installation).

Every method gives one of these, except `publishRuntime`, which gives nothing. A method rejects if the platform itself fails.

| `status`  | What to do                                                        |
| --------- | ----------------------------------------------------------------- |
| `done`    | Nothing. What the method found is beside it.                      |
| `later`   | Ask for the same again in a minute, and count how often.          |
| `refused` | Show `reason` to whoever asked. Nothing has changed for visitors. |

One `later` means nothing, but `later` has no end: a project whose Runtime never answers gets it each time. Tell an administrator after about ten minutes of it, with the last `reason`.

Everything that changes a project's scripts or domains holds the project while it works, and any other change gets `later`. So nobody who calls has to put a deployment, a secret and a domain in order. The one that holds it renews a small file in the bucket every 15 seconds. If its process dies, the next one goes on after a minute.

### Deploy, roll back, upgrade, take offline, delete

The project's record says what is wanted, and `converge` makes Cloudflare match it:

```ts
const outcome = await cloud.converge(project, { wanted, noteRelease, report });
```

- `wanted()` reads the record. It gives `{ state: "online", build, runtime, domain, visitors }`, `{ state: "restoring", build, runtime, backup, visitors }`, `{ state: "offline", goesAt }` or `{ state: "deleted", goesAt }`, or `null` when the record names another run. Each also has `known`, the highest release that the record knows. `converge` calls it before each step.
- `noteRelease(release)` writes the next `known` into the record. `converge` calls it before visitors get the release, and it has to work, or the next run takes the record for an old one.
- An earlier `build` is a rollback, and a newer `runtime` is an upgrade. Both go through the same tests as a deployment.
- `domain` is one of the project's own domains, once visitors reach the site there, or `null`. Links in emails then lead to it. A domain that isn't connected to the project is `refused`.
- A build is `refused` until the secrets that its site needs are there. The reason names them. A site goes online without payment keys. After `setSecret` or `deleteSecret` for the `runtime`, call `converge` again. It tells the payment companies about the change, also about a new value of the same key.
- `visitors` is where most of them are, or `null`. It only counts when the project's database is made, so it has to stay the same.
- `restoring` makes the bucket and a Runtime with an empty database, for a project that has no data yet. Then the command can fill both through the door `restore`, and `online` comes after that. `backup` is the ID of the backup. A project with other data is `refused`.
- `offline` keeps the data, the secrets and Studio. `deleted` deletes everything at once, also the webhooks at payment providers, so the record waits for its date before it asks for that. The project was `offline` with the same `goesAt` before.
- `report(step)` hears what happens next, in words for a person.

With `done` comes the `state`, and with that:

- `online`: `release` is the number that visitors get. `payments` has the companies with which nobody can pay yet, each with the names of the missing `keys`. `isEverywhere` is `false` if some visitors may still see for a minute that there is no site.
- `offline` and `restoring`: `release` is `null`.
- `outdated`: the record is older than Cloudflare, so nothing was changed. `findLive` says what the project is now.
- `deleted`: `release` is `null`. `webhooks` has those that stay at a payment provider, because the site had no working key any more. Whoever deletes the project has to delete them there by hand. It is `null` if the project's Runtime didn't answer, and then there may be some. Asking again later gives the same answer.

Any run can stop anywhere and start again, so one step of a `site.workflow` can call it, and a `site.job` can call it for a project that isn't where it should be.

### Uploads

```ts
const offer = await cloud.offerBuild(project, manifest, needed);
```

1. The CLI makes the manifest and the files with `packBuild(await readBuild(folder))` from `@repo/deploy`.
2. `offerBuild` gives `build` and `missing`. Each missing file has a `url` and `headers`.
3. The CLI sends each missing file with `PUT`. The hash and the size are signed into the address. `converge` also checks the hash of each file that it reads, and refuses the build if one is wrong.
4. The CLI offers the build again. When nothing is missing, `build` can be wanted. The Cloud site then writes the build into its records, and `deploy` takes only what it finds there.

A build has at most 1,000 files, 10 MB in one file, 20 MB of code and 500 MB together. A project keeps the live build, that of its preview and those in `needed`, which are the last ten releases and what waits to go online. Of all others, such as earlier previews, the last nine stay. Together they have less than 2 GB, and what is first in `needed` stays first. `offerBuild` deletes the others, and `converge` refuses a build that is gone.

### Previews

```ts
const outcome = await cloud.putPreview(project, build, { claim, note });
await cloud.endPreview(project, isOver);
```

`putPreview` shows a build at `https://<project>--<12 random characters>.<sites domain>`, beside the live site and with its data. It is `refused` for a project that isn't online. A project has one preview. Another build replaces it at the same address, until `endPreview` ends it. `done` comes with its `address` and a `problem`, which says why it can't show its first page or that it hasn't answered yet. The preview is there all the same. `problem` is `null` if it works.

Both hold the project while they change it, and the record of a preview has to change with them. So `putPreview` calls `claim` before anything is there, and `note(address)` once the build is. If one of them rejects, `putPreview` does as well. `endPreview` calls `isOver` and leaves the preview alone if that gives `false`. Without `isOver` it always ends it.

A build with a search is `refused` as long as the live site has none, because the live Runtime has no index then.

A preview is code that nobody deployed, next to live data. So everything is closed that isn't needed to look:

- **Its script** is in the namespace `previews`, under the start of its address. It has no secret of the site and no workflows. A site only runs a handler for a binding that says `fromPakshi`, and no Runtime is bound to a preview.
- **Its only way to the Runtime** is the edge's `PreviewToRuntime`, which opens the door `preview`. There the Runtime answers the calls that are marked with `reads`, and refuses all others. Of the addresses below `/pakshi/` it has files, the questions of a form and the number of the release. Everything else leads to a page that says that this is only a preview. A Runtime that is older than this door has nothing behind it.
- **Nobody is signed in,** whatever cookies a request has. `site.rateLimit` counts nothing.
- **Nothing calls it.** Jobs, workflows and the domains of customers only know the live site.
- **The edge** says `noindex` with every answer, and keeps the address from other sites with a `Referrer-Policy`.

A call that is marked with `reads` must not write anything for a preview. `cloud/edge/tests/integration/reading-calls.test.ts` asks all of them and compares the tables.

A preview takes about 7 seconds. In the first minute after a preview was made, Cloudflare goes on with the build before for a while, and then the next one takes up to a minute. `putPreview` waits until the new build answers, without holding the project. It gives the release two minutes and then the first page two more, and it stops when somebody ends the preview.

The name of the script is written into the project's folder in the bucket before the script is uploaded. `converge` reads it there, so no preview outlives a site that goes offline.

### Domains of customers

```ts
const domain = { hostname: "www.example.com", proof };
const { records } = await cloud.domainRecords(project, domain);
const outcome = await cloud.setDomain(project, domain);
```

The owner of the domain sets two records in their DNS:

| Type    | Name                      | Value                      | What it does                              |
| ------- | ------------------------- | -------------------------- | ----------------------------------------- |
| `TXT`   | `_pakshi.www.example.com` | `pakshi-project=...`       | Proves that the domain is theirs          |
| `CNAME` | `www.example.com`         | `<project>.<sites domain>` | Brings visitors, and gets the certificate |

Show the records first, and call `setDomain` once they are set. A resolver can remember for half an hour that a record wasn't there. `setDomain` brings the domain one step further each time. `state` is `unproven` until the `TXT` record is there, `waiting` until Cloudflare has the certificate, and then `ready`. `problem` has Cloudflare's own words, if it has any. `isRenewing` says that the hostname itself works and only its certificate is on its way, so a domain that was `ready` still shows the site. After `ready`, `wanted` can have the hostname as `domain`.

- `proof` is a random text that the record of the domain keeps. It belongs to one project. Another project can't take over a domain whose owner left Pakshi Cloud and still points it here.
- `example.com` itself can't have a `CNAME` in most DNS. It needs a provider that can point it at another name, which is called `ALIAS`, `ANAME` or CNAME flattening.
- A project has at most 10 domains, and the first one after its first deployment.
- `removeDomain` takes effect at once. Links in emails lead to the domain until `converge` has run with another `domain`. Deleting a project removes its domains.
- This is [Cloudflare for SaaS](https://developers.cloudflare.com/cloudflare-for-platforms/cloudflare-for-saas/plans/). In December 2026 the zone's first 100 hostnames are free and each further one costs $0.10, up to 50,000. Wildcards need an Enterprise plan. Cloudflare stops looking for the `CNAME` after a week, and `setDomain` lets it look again.

### The rest

- `setSecret`, `listSecrets` and `deleteSecret`. A value is only in Cloudflare, and each upload keeps it. With a build, `listSecrets` also says in `missing` what that build needs, and in `companies` at which payment companies somebody can pay.
- `linkForOwner` gives a link with which somebody becomes an owner in the project's Studio. `linkForAccount` gives one with which somebody signs in on the project's site without a code, as `pakshi sign-in` does.
- `findLive` gives `live`: the `build` with its `format`, the `runtime` and the `release` that visitors get now, or `null` for a site that isn't online. `known` and `goesAt` are what the record should have. Ask it after a refusal, because an earlier run can have switched visitors without anybody writing it down.
- `openDoor` gives the address of the project's Runtime, and the headers with which it takes orders for one purpose: `import`, `backup` or `restore`.
- `planBackup` says what a command has to know before it copies a project: the live release and the names of the secrets. `exportDatabase` gives Cloudflare's own copy of the database at one moment, as a ZIP, and answers `later` until Cloudflare has that moment. The files of a backup and all of a restore go through the doors, with the same code as in an owner's account.
- `findMoment` gives the bookmark of the database's state at a time in the last 30 days, and refuses a time that has none. `rewind` takes the project back there. Right before it begins, it tells `note` the state from before, for whoever wants to undo it. It is `done` once the records fit the site, and `problem` says why they are today's again. With the `id` of a rewind that is over, it changes nothing.
- `planDeployment` says what a deployment would do.
- `listRuntimes` gives the versions that `publishRuntime` has stored, and `findFormats` the formats of a build with which one works. `refuseUpgrade` says why a live release can't get it.
- `noteTime` and `lastTime` keep a time in the bucket. The Cloud site writes the same time into its records first, and finds out that it was restored if those have an earlier one.
- `openSource` gives the `newest` commit of a project's source with its text, and makes its repository before the first one. `askGit` passes on one request of `git`, to save or to read.
- `isNameTaken` gives `isTaken`. It asks Cloudflare, also about deleted projects, after `refuseProjectName` from `@repo/cloud-contract` had no objection.
- `publishRuntime` stores a version of Pakshi's Runtime with Studio. No project gets it until its record says so.
- `reconcile(projects)` lists what Cloudflare and the bucket have without a project, what a project misses, and which project runs something else than is wanted. In `problems` it says if the token may not see the sources. It changes nothing. Run it after the Cloud site was restored from a backup.

## What one project may use

All projects share the limits of one Cloudflare account, so each of them has limits. The edge counts workflows and emails in one place, with the numbers in `cloud/edge/src/limits.ts`. A project's own object counts its jobs and its recordings, because all of its code is Pakshi's.

| What                | Limit                        | Above it                                                                                               |
| ------------------- | ---------------------------- | ------------------------------------------------------------------------------------------------------ |
| Jobs                | 300 a minute, and 10 at once | They wait in the project's database. Codes for signing in don't count, and have 10 places of their own |
| Time for one job    | 10 minutes                   | It comes again, and staff see it when it ends                                                          |
| Starts of workflows | 300 a minute                 | `start` throws                                                                                         |
| Open workflow runs  | 2,000                        | `start` throws                                                                                         |
| Emails              | `EMAILS_A_DAY`               | They come again, and staff read why                                                                    |
| Recordings heard    | 10 hours a day               | The rest goes on the next day, and staff read why                                                      |

The Runtime counts a recording before it asks, so a failure counts too, and so does a recording that is deleted afterwards. A file that can't be cut into pieces counts by its size, as if it had 16,000 bits for each second. The numbers for jobs and recordings are in `cloud/projects/src/deploy/runtime-script.ts`. An hour costs the platform about $0.03. The account takes 720 requests a minute for speech. Ten hours are about 420 requests, and up to 1,200 in a language such as Hindi.

A workflow that wakes up while its site is offline waits and goes on when the site is back. It ends once the project is deleted.

## What a call costs

Cloudflare's API takes 1,200 requests in five minutes, from all projects together. Above that it refuses everything for five minutes. So `openCloud` keeps the last 100 for others, and every call that needs one of them gets `later`. That protects the installation, but a customer who asks all the time can still use up what the others need. So the Cloud site limits what can be asked for one project or team. The limits are where they are used, with `limitTo` in `cloud/site/src`.

| What                         | Limit                        |
| ---------------------------- | ---------------------------- |
| Deployments with rollbacks   | 3 a minute, and 30 an hour   |
| Offers of a build            | 120 an hour                  |
| Previews                     | 6 an hour                    |
| Links for an owner           | 20 an hour                   |
| New projects, by team        | 20 an hour                   |
| Calls that change secrets    | 10 a minute, and 60 an hour  |
| Looks at the secrets         | 20 a minute, and 120 an hour |
| Changes and looks at domains | 10 a minute, and 60 an hour  |
| Deleting and bringing back   | 10 an hour                   |
| Moves to another team        | 10 an hour                   |
| Requests of `git`            | 300 an hour                  |
| People added, by team        | 30 an hour                   |
| Dry runs of a deployment     | 5 a minute, and 60 an hour   |
| Doors to a Runtime, by kind  | 5 a minute, and 60 an hour   |
| Links to sign in on the site | 10 a minute, and 60 an hour  |
| Backups                      | 3 a minute, and 10 an hour   |
| Restores                     | 3 a minute, and 20 an hour   |
| Rewinds                      | 2 a minute, and 10 an hour   |

A run that the platform keeps failing at waits longer each time, up to four minutes.

| Call                                                     | Requests                             |
| -------------------------------------------------------- | ------------------------------------ |
| `converge` for a first deployment                        | 24, or 29 with search                |
| `converge` for another build                             | 18                                   |
| `converge` for another Runtime, or after a new key       | about 20                             |
| `converge` with nothing to do                            | 6                                    |
| `converge` to make a project ready for a restore         | 11                                   |
| `converge` to take a site offline                        | 5                                    |
| `converge` to delete a project                           | about 15                             |
| `putPreview`                                             | 6                                    |
| `endPreview`                                             | 1, or 0 without a preview            |
| `setSecret`, `deleteSecret`                              | 5, 6                                 |
| `setDomain`                                              | 4 to 7                               |
| `removeDomain`                                           | 3                                    |
| `openDoor`, `linkForOwner`, `linkForAccount`, `renewKey` | 3                                    |
| `planBackup`, `planDeployment`                           | 5                                    |
| `exportDatabase`                                         | 5 each time that it is asked         |
| `findMoment`, `rewind`                                   | 3                                    |
| `isNameTaken`, `findLive`                                | 3                                    |
| `listSecrets`                                            | 2                                    |
| `offerBuild`                                             | 0, or 4 to tidy up                   |
| `reconcile`                                              | 10, and more pages for many projects |
| `domainRecords`, `publishRuntime`                        | 0                                    |

Requests to R2's S3 API, to Artifacts and to a project's Runtime don't count. So a new Runtime reaches about 50 projects in five minutes. The numbers are from the pretend Cloudflare of the tests, where nothing has to be asked twice.

## What a site knows about its visitor

|                    | In its owner's account   | On Pakshi Cloud                                        |
| ------------------ | ------------------------ | ------------------------------------------------------ |
| `CF-Connecting-IP` | The visitor's address    | The same                                               |
| `CF-IPCountry`     | The visitor's country    | The same. The edge sets it, whatever the visitor sends |
| `request.cf`       | City, time zone and more | Missing, because projects are kept apart               |

## How many projects fit

Cloudflare's limits for a paid account in December 2026 are 1,000,000 buckets and 50,000 Vectorize indexes. A project has a bucket and at most one index, and all its Workers are in dispatch namespaces, which have no limit. Each project's database is in an object of its own, and one can have 10 GB. An account can have 500 classes of objects, but the classes of scripts in a dispatch namespace don't count: on 26 December 2026, a trial with 520 projects had no trouble. The indexes above 50,000 cost $0.10 a month each. So every project has an index of its own, and no Worker is bound to another project's passages.

A project that nobody visits costs little beside its storage. Its object sleeps until its next job, and Pakshi's own schedules wake it once a night, all of them in one minute. A project that is offline does nothing by itself: `converge` tells its object to rest, and the next release that goes live wakes it.

## Run an installation

`pnpm --filter @repo/cloud-infra run deploy --stage production` needs these variables: `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `CLOUD_NAME`, `SITES_DOMAIN`, `STUDIO_DOMAIN`, `EMAIL_ADDRESS` and `ENGINE_TOKEN`. `CLOUD_NAME` has at most 17 characters. `ENGINE_TOKEN` is the token for the engine, with the permissions that [the Cloud site's token](#put-the-cloud-site-online) has. If a domain is a subdomain, also `SITES_ZONE` or `STUDIO_ZONE`. The two domains must be different registrable domains, and each needs a certificate for `*.<domain>`. In production they also need two zones. Alchemy refuses to delete the namespaces, the bucket and the KV namespace of the stage `production`.

Then make the keys for R2's S3 API in Cloudflare's dashboard, under R2 and "Manage API tokens". Create an account API token with the permission "Object Read & Write", and only for the bucket `<CLOUD_NAME>-builds`. Its access key ID and its secret access key are `bucketKeys`. Cloudflare shows the secret once.

If `SITES_DOMAIN` is a zone of its own, customers can bring their own domains. First enable Cloudflare for SaaS there, under SSL/TLS and "Custom Hostnames", which asks for a way to pay. The stack then sets the fallback origin and a route `*/*` to the edge, so nothing else can be in that zone. The API token of the Cloud site needs "SSL and Certificates: Edit" for the zone.

The source of the projects needs nothing in the stack. Its namespace isn't in the stack either, so `destroy` leaves it. Delete it with `DELETE /accounts/<account>/artifacts/namespaces/<CLOUD_NAME>` once its repositories are gone. Cloudflare doesn't make a namespace again by itself if one with its name was deleted: `openSource` then fails with "Namespace is not active". Make it with `POST /accounts/<account>/artifacts/namespaces` and `{ "namespace": "<CLOUD_NAME>" }`.

Several installations can share an account, and each can have a project with the same name. Every script starts with the installation's `CLOUD_NAME`, so give each another one.

## Put the Cloud site online

It is a site like any other, in the organization's own account. Its secrets have what it needs to reach the projects, which can be in another account.

1. Write the name of the organization, its domains and the address of its emails into `cloud/site/src/organization.ts`, and `cloud/site/pakshi.json` with the account and the name, as [the guide for deploying](../docs/deploy.mdx) says. In the account of the projects, its name can't start with `CLOUD_NAME`, or `reconcile` takes its data for that of a project.
2. Set these secrets with `npx pakshi secret set <name>`. The first is what the stack printed. It prints a JavaScript object, so write it as JSON on one line. In Cloudflare's dashboard, the token needs these permissions for the account of the projects, each to edit: Workers Scripts, Workers R2 Storage, Workers KV Storage, Vectorize and Artifacts. If customers can bring their own domains, it also needs SSL and Certificates for the zone of `SITES_DOMAIN`. Give it nothing else. It can delete every project, so keep it only in this secret.

| Secret                                   | Value                                              |
| ---------------------------------------- | -------------------------------------------------- |
| `ADMINISTRATOR`                          | The email address of the first administrator       |
| `INSTALLATION`                           | `Installation` in `cloud/projects/src/platform.ts` |
| `CLOUDFLARE_ACCOUNT`, `CLOUDFLARE_TOKEN` | The account of the projects, and the token for it  |
| `BUILDS_KEY_ID`, `BUILDS_KEY_SECRET`     | `bucketKeys` from above                            |

3. Run `pnpm --filter @repo/cloud-site publish-runtime` with the same names as variables. It stores Pakshi's Runtime for the projects. The site gives the first version to everybody by itself.
4. Run `npx pakshi deploy`, and `npx pakshi domain add` for its domain. The command looks for it at `https://cloud.arishi.dev`, or where `PAKSHI_CLOUD` says.

## Give the projects a new version of Pakshi

1. Run `publish-runtime` again. A minute later, the version is on the page "Installation", under "Versions of Pakshi". No project has it yet.
2. Press "Try it on a site…" for some sites. The page of each says under "Version of Pakshi" which one it has. If it didn't work, the site keeps the one before, and the version names it. Until step 3, it keeps the version that it tries.
3. Press "Give it to all". From then on, four projects at a time get it, and each new deployment brings it. That takes about 80 of Cloudflare's requests a minute, of the 240 that all projects share.

The version says how many projects have it, how many wait, how many can't get it yet, and for which it didn't work.

- **A project can't take it.** Its live release was built with a version of `pakshi` that is too old for the Runtime, or something else about the project is in the way. That isn't a failure of the version. The project keeps what it has and says why. If a newer `pakshi` helps, its leads get one email, and not again with each version. The next deployment gives it another chance.
- **It fails.** The project keeps the version before, and visitors notice nothing. The version is then marked as "Stopped". It stops after three failures, and among more than 150 projects after 2 of 100. The other projects keep what they have, also when somebody deploys. Then publish a version that is mended, or press "Give it to all" again to go on with the others.
- **It has to wait.** If Cloudflare's own limit or another change is in the way, the project gets the version later.

To go back, press "Go back to it" on an earlier version.

## Backups

**The projects.** The platform makes no backups of its own. Cloudflare keeps every state of a project's database for 30 days, and `pakshi rewind` goes back to any time in them, or up to a few minutes before it. That is closer to a mistake than a nightly copy, and costs nothing. It doesn't help with three things:

- **A database that is deleted.** It goes with the script of the project's Runtime, and so does its history. So a project must stay for some days after somebody deletes it.
- **Files.** R2 keeps no earlier versions. Pakshi never changes a file, and deletes one only a day after its last record is gone for good.
- **The loss of the whole Cloudflare account.** Then only copies outside of it help. Its customers can make them with `pakshi backup`, and should for what they can't lose.

**The Cloud site.** Make a backup of it every day, outside of its account, with `npx pakshi backup <folder>` in `cloud/site`.

After a mistake in its records, use `npx pakshi rewind`, and go on with step 3 below, because it leaves the same differences as a restore. If the site or its database is gone, restore it:

1. Set the secrets of [Put the Cloud site online](#put-the-cloud-site-online) for the new name.
2. Run `npx pakshi restore <folder>`, and move the domain.
3. The site finds out by itself that its records are from before. That takes a minute. The page "Installation" then begins with "This website was brought back from a backup". "Compare now" works before that. Each project whose record says something else than Cloudflare is there too, under "Sites that need you". Nothing happens to those projects until you decide. A customer who deploys one reads that we look at it. Offers to another team end at once, because one can have been taken back or accepted since.
4. Press "Compare now" on that page, under "Records and Cloudflare". It changes nothing, and lists the differences:

| It says                               | What happened, and what to do                                                                                                                                                                                                                                                                           |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Nobody has this site here             | Somebody made the project after the backup, or it is left from one that was deleted. Visitors still get its site, but nobody can manage it. Its people will ask why they don't see it. Then press "Give it to a team…" beside it. It brings the source of the live release along, and ends its preview. |
| Another preview than the record knows | Somebody made or ended a preview after the backup. It ends by itself within some minutes, because nobody could end it, and whoever has its link reads the live data. The project's people can make another one.                                                                                         |
| The record says something else        | Somebody deployed after the backup, or the project was taken offline, deleted or brought back since.                                                                                                                                                                                                    |
| Missing in Cloudflare                 | The project was deleted for good after the backup, or parts of it are gone. "Make it as recorded" on its page makes the parts again, without their data. The name of a deleted project is used up, so its people delete the project once more.                                                          |

5. Press "Write down what visitors get, for all". Each record then says what Cloudflare has, also that a site is offline or deleted. It also finds the source of the live release, if that is the last one that was saved. The source of the other releases since the backup is still in the repository, where each commit names its build. Before that, look at the projects that should be something else, and press "Make it as recorded" on their pages. A site that was offline then comes back with the release that its record knows, so its people may have to deploy again.
6. If you had given another version of the Runtime to all projects since the backup, press "Give it to all" on it again. Otherwise the next deployment of a project brings an earlier one back.
7. Press "Tell the leads". Every lead and administrator gets an email with the time of the backup.

They have to look, because these things from before the backup are back, and nobody else can know which of them are wrong:

- People who were removed since are here again, and people have the role that they had. Remove them once more. That also takes them out of every Studio.
- Deploy keys and logins that were ended since work again.
- A project that moved since is in its earlier team again. Move it once more.
- People, deploy keys and domains that were added since are missing. A site still works at such a domain, and its emails lead to the address of Pakshi Cloud from the next deployment on, until somebody connects the domain again.

People sign in again. They run `pakshi login` again on computers that they connected after the backup.

To work on the site, `pnpm --filter @repo/cloud-site dev` needs the same names in `cloud/site/.dev.vars`. Its tests use a fake account instead, which `cloud/projects/tests/serve.ts` starts.

## Prove a change

1. Deploy a stage of your own with `CLOUD_NAME=pakshi-try-cloud`, `EMAILS_A_DAY=2`, and domains in `arishi.dev`.
2. Set `BUCKET_KEY_ID` and `BUCKET_KEY_SECRET` to keys for the bucket `pakshi-try-cloud-builds`. Without them, a Worker answers in place of R2's S3 API, and the scenario `uploads` says that it proves nothing about R2. With the keys it proves that a signed address takes one content only, and that the lease of a project and the claim on a domain have one winner.
3. Run `pnpm --filter @repo/cloud-proof prove`. Name a scenario to run only that one: `change`, `data`, `domain`, `edge`, `offline`, `parity`, `preview`, `stop`, `uploads` or `worker`.
4. Delete the stage with `pnpm --filter @repo/cloud-infra run destroy --stage <name>`.

If the script stops halfway, `node cloud/proof/scripts/clean.ts` deletes its projects.

To prove the Cloud site too, publish the Runtime and put the site online as above, with names that start with `pakshi-try-`. Without keys for R2 or a certificate for the trial's domains, requests have to go through the Worker in `cloud/proof/driver/front.ts`. `passOnCode` in `cloud/projects/tests/pass-on.ts` makes the code for that. Put it in front of the site's built `index.js`, and load it into the command with `node --import`. The Worker needs a name in `arishi.dev`, because one Worker on `workers.dev` can't ask another one there.
