# Pakshi Cloud

Pakshi Cloud hosts sites for people without a Cloudflare account of their own. This folder has the half that runs projects. The Cloud site, with accounts, organizations and the API for the CLI, comes later and uses it.

| Workspace        | One sentence                                                                        |
| ---------------- | ----------------------------------------------------------------------------------- |
| `cloud/edge`     | The Worker between visitors and projects, and between the two Workers of a project. |
| `cloud/projects` | Brings a project in Cloudflare to what is wanted, and stores its builds.            |
| `cloud/contract` | The rule for project names.                                                         |
| `cloud/infra`    | The Alchemy stack: namespaces, edge, queue, KV, bucket and routes.                  |
| `cloud/proof`    | A site and a script that prove an installation on a real account.                   |

A project has the same two Workers as a site in its owner's account, with its own database and bucket. Its scripts have the project's name in four dispatch namespaces: the live site and Runtime, and a candidate of each that nobody visits. The database, the bucket and the stored builds have the project's ID. An ID and a name are never used again after a project is deleted.

## What the Cloud site calls

Everything goes through `openCloud` in `@repo/cloud-projects`. It returns promises, so that a site can use it without Effect.

```ts
const cloud = openCloud({ installation, account, token, masterSecret, uploadKeys });
```

`installation` is what the stack prints. `uploadKeys` are keys for R2's S3 API that may write to the bucket with the builds.

### Deploy, roll back, upgrade, take offline, delete

The project's record says what is wanted, and `converge` makes Cloudflare match it:

```ts
const outcome = await cloud.converge(project, { wanted, report });
```

- `wanted()` reads the record. It gives `{ state: "online", build, runtime }`, `{ state: "offline" }` or `{ state: "deleted" }`, or `null` when the record names another run. `converge` calls it before each step.
- An earlier `build` is a rollback, and a newer `runtime` is an upgrade. Both go through the same tests as a deployment.
- `offline` keeps the data, the secrets and Studio. `deleted` deletes everything at once, so the record waits for its date before it asks for that.
- `report(step)` hears what happens next, in words for a person.

| `status`  | What to do                                                           |
| --------- | -------------------------------------------------------------------- |
| `done`    | Nothing. `release` is the number that visitors get.                  |
| `later`   | Start another run in a minute. Nothing is wrong.                     |
| `refused` | Show `reason` to whoever deployed. Visitors still get what they got. |

It rejects if the platform itself fails. Any run can stop anywhere and start again, so one step of a `site.workflow` can call it, and a `site.job` can call it for a project that isn't where it should be.

### Uploads

```ts
const offer = await cloud.offerBuild(project, manifest);
```

1. The CLI makes the manifest and the files with `packBuild(await readBuild(folder))` from `@repo/deploy`.
2. `offerBuild` gives `{ refused }`, or `{ build, missing }`. Each missing file has a `url` and `headers`.
3. The CLI sends each missing file with `PUT`. R2 refuses bytes with another hash or size, because both are signed into the address.
4. The CLI offers the build again. When nothing is missing, `build` can be wanted.

### The rest

- `setSecret` and `listSecrets`. A value is only in Cloudflare, and each upload keeps it.
- `linkForOwner` gives a link with which somebody becomes an owner in the project's Studio.
- `isNameTaken` asks Cloudflare, after `refuseProjectName` from `@repo/cloud-contract` had no objection.
- `publishRuntime` stores a version of Pakshi's Runtime. No project gets it until its record says so.
- `reconcile(projects)` lists what Cloudflare has without a project, and what a project misses. It changes nothing. Run it after the Cloud site was restored from a backup.

## Run an installation

`pnpm --filter @repo/cloud-infra run deploy --stage production` needs these variables: `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `CLOUD_NAME`, `SITES_DOMAIN`, `STUDIO_DOMAIN` and `EMAIL_ADDRESS`. If a domain is a subdomain, also `SITES_ZONE` or `STUDIO_ZONE`. The two domains must be different registrable domains, and each needs a certificate for `*.<domain>`. Alchemy refuses to delete the namespaces, the bucket and the KV namespace of the stage `production`.

A new installation starts its clock up to 15 minutes later, because Cloudflare takes that long for a new cron trigger.

## Prove a change

1. Deploy a stage of your own with `CLOUD_NAME=pakshi-try-cloud`.
2. Run `pnpm --filter @repo/cloud-proof prove`. Name a scenario to run only that one: `change`, `edge`, `stop` or `worker`.
3. Delete the stage with `pnpm --filter @repo/cloud-infra run destroy --stage <name>`.

If the script stops halfway, `node cloud/proof/scripts/clean.ts` deletes its projects.
