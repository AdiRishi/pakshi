import { isPreviewName, nameInScript } from "@repo/cloud-edge/names";
import { Account, at, Cloudflare, listSearchInstances } from "@repo/deploy/shared";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SchemaTransformation from "effect/SchemaTransformation";

import { listOnline, listDomains } from "./account/directory.ts";
import { listHostnames } from "./account/hostnames.ts";
import { listScripts as listTagged } from "./account/scripts.ts";
import { allPreviews, environment } from "./builds/previews.ts";
import { listFolderOwners } from "./builds/store.ts";
import { listClaims } from "./claims.ts";
import { readOwner, readRuntimeLabel, readSiteLabel, readSiteMark } from "./deploy/labels.ts";
import { type Seen, seenIn } from "./deploy/look.ts";
import type { Wanted } from "./deploy/step.ts";
import { nameInMark, Platform, type Project, siteAddress } from "./platform.ts";
import { listSourceOwners } from "./source.ts";

const Named = Schema.Struct({ name: Schema.String });
const Buckets = Schema.Struct({ buckets: Schema.Array(Named) }).pipe(
  Schema.decodeTo(
    Schema.Array(Named),
    SchemaTransformation.transform({
      decode: ({ buckets }) => buckets,
      encode: (buckets) => ({ buckets }),
    }),
  ),
);

const listBuckets = Effect.fnUntraced(function* (prefix: string) {
  const { id } = yield* Account;
  const { list } = yield* Cloudflare;
  const found = yield* list({
    doing: "list the buckets",
    permission: "Workers R2 Storage: Edit",
    method: "GET",
    path: at`/accounts/${id}/r2/buckets`,
    query: { name_contains: prefix, per_page: "1000" },
    answer: Buckets,
  });
  return found.map(({ name }) => name);
});

type Kind =
  | "site"
  /** Only keeps the name and the secrets of a site that isn't online. */
  | "placeholder"
  /** Its object has the project's database. */
  | "runtime"
  | "site candidate"
  | "preview"
  | "bucket"
  | "search index"
  /** Its folder in the bucket with all builds. */
  | "builds"
  /** Its repository in Cloudflare Artifacts. */
  | "source"
  | "online mark"
  /** Leads visitors to a project. */
  | "domain"
  /** Cloudflare for SaaS has it in the zone, and it can cost money. */
  | "hostname"
  /** Keeps a domain from all other projects. */
  | "domain claim";
/** These have the project's name. */
const named: ReadonlySet<Kind> = new Set([
  "site",
  "placeholder",
  "runtime",
  "site candidate",
  "online mark",
]);

/** Something in Cloudflare. `owner` is a project's ID, as far as Cloudflare knows it. */
export interface Thing {
  readonly kind: Kind;
  readonly name: string;
  readonly owner: string | null;
}

/** What each project that is online has. Only its build says whether it needs a search. */
const needed = ["site", "runtime", "bucket", "online mark"] as const;

function isAsWanted(wanted: Wanted, { live, known, goesAt }: Seen) {
  if (known > wanted.known) return false;
  switch (wanted.state) {
    case "online":
      return live?.build === wanted.build && live.runtime === wanted.runtime;
    case "restoring":
      return live === null;
    case "offline":
    case "deleted":
      return live === null && goesAt === wanted.goesAt;
  }
}

/** The scripts of a namespace, each with the name of its project or its preview. */
const listScripts = Effect.fnUntraced(function* (namespace: string) {
  const { prefix } = yield* Platform;
  const found = yield* listTagged(namespace);
  return found.map(({ name, tags }) => ({
    name: nameInScript(prefix, name),
    tags,
    owner: readOwner(tags)?.project ?? null,
  }));
});

const inventory = Effect.fnUntraced(function* (projects: readonly Project[]) {
  const platform = yield* Platform;
  // Whatever starts like this counts as a project's, so the Cloud site itself needs another name.
  const start = `${platform.prefix}-`;
  const previews = yield* Effect.forEach(
    yield* allPreviews,
    Effect.fnUntraced(function* ({ id, preview }) {
      return { id, preview, address: yield* siteAddress(environment(preview)) };
    }),
  );
  const ownerOfPreview = new Map(
    previews.map(({ id, preview }) => [environment(preview).name, id]),
  );
  const previewBuckets = new Set(previews.map(({ preview }) => start + preview));
  const previewScripts = yield* listScripts(platform.previews);
  const siteScripts = yield* listScripts(platform.sites);
  // One token can miss this permission alone, and everything else can still be compared.
  const sources = yield* listSourceOwners.pipe(
    Effect.map((ids) => ({ ids, problems: [] })),
    Effect.catchTag("PermissionMissing", ({ message }) =>
      Effect.succeed({ ids: [], problems: [message] }),
    ),
  );
  const claims = yield* listClaims;
  const { runtimes, candidates, buckets, indexes, online, builds, domains, hostnames } =
    yield* Effect.all(
      {
        runtimes: listScripts(platform.runtimes),
        candidates: listScripts(platform.siteCandidates),
        buckets: listBuckets(start),
        indexes: listSearchInstances,
        online: listOnline,
        builds: listFolderOwners,
        domains: listDomains,
        hostnames:
          platform.domainsZone === null ? Effect.succeed([]) : listHostnames(platform.domainsZone),
      },
      { concurrency: 4 },
    );
  const liveRuntimes = runtimes.filter(({ name }) => !isPreviewName(name));
  const installed = new Map(liveRuntimes.map(({ owner, tags }) => [owner, readRuntimeLabel(tags)]));
  const sites = siteScripts.map(({ name, owner, tags }) => {
    const site = readSiteLabel(tags);
    const runtime = installed.get(owner);
    return {
      name,
      owner,
      seen: seenIn(site, runtime, readSiteMark(tags)),
    };
  });
  const byName = new Map(projects.map(({ name, id }) => [name, id]));
  // Cloudflare's filters also find names with the prefix in the middle.
  const storage = (kind: "bucket" | "search index", name: string, mark = name) =>
    mark.startsWith(start) ? [{ kind, name, owner: mark.slice(start.length) }] : [];
  const scripts = (kind: Kind, found: readonly Pick<Thing, "name" | "owner">[]) =>
    found.map(({ name, owner }) => ({ kind, name, owner }));
  const owned = (
    kind: Kind,
    names: Iterable<string>,
    owner: (name: string) => string | undefined,
  ) => Array.from(names, (name) => ({ kind, name, owner: owner(name) ?? null }));
  const claimedBy = (name: string) => claims.get(name);
  const { site, placeholder } = Object.groupBy(sites, ({ seen }) =>
    seen.live ? "site" : "placeholder",
  );
  const things = [
    ...scripts("site", site ?? []),
    ...scripts("placeholder", placeholder ?? []),
    ...scripts("runtime", liveRuntimes),
    ...scripts(
      "preview",
      runtimes.filter(({ name }) => isPreviewName(name)),
    ),
    ...scripts("site candidate", candidates),
    ...scripts("preview", previewScripts),
    ...buckets.flatMap((name) =>
      name === platform.builds || previewBuckets.has(name) ? [] : storage("bucket", name),
    ),
    ...indexes.flatMap(({ id, metadata }) =>
      storage("search index", id, nameInMark(metadata?.worker_domain ?? "") ?? ""),
    ),
    ...owned("online mark", online, (name) => byName.get(name)),
    ...owned("builds", builds, (id) => id),
    ...owned("source", sources.ids, (id) => id),
    ...owned("domain", domains, claimedBy),
    ...owned("hostname", hostnames, claimedBy),
    ...owned("domain claim", claims.keys(), claimedBy),
  ];
  return { things, sites, previews, ownerOfPreview, problems: sources.problems };
});

/**
 * Compares Cloudflare with the records of the Cloud site, which can be older after a restore. It
 * changes nothing.
 */
export const reconcile = Effect.fn("reconcile")(function* (
  projects: readonly (Project & { readonly wanted: Wanted })[],
) {
  const { things, sites, previews, ownerOfPreview, problems } = yield* inventory(projects);
  const byId = new Map(projects.map((project) => [project.id, project]));
  const isKnown = ({ kind, name, owner }: Thing) => {
    const project = owner === null ? undefined : byId.get(owner);
    if (kind === "preview") return !!project && ownerOfPreview.get(name) === owner;
    return !!project && (!named.has(kind) || project.name === name);
  };
  const seenByOwner = new Map(sites.map(({ owner, seen }) => [owner, seen]));
  const mismatched = projects.flatMap(({ id, name }) =>
    seenByOwner.get(id)?.mismatched ? [{ id, name }] : [],
  );
  const behind = projects.flatMap(({ id, name, wanted }) => {
    const seen = seenByOwner.get(id);
    if (!seen || seen.mismatched) return [];
    // One that never was online only misses its site.
    if (!seen.live && !seen.known && wanted.state === "online") return [];
    return isAsWanted(wanted, seen) ? [] : [{ id, name, seen }];
  });
  const isBehind = new Set(behind.map(({ id }) => id));
  const known = new Set(things.filter(isKnown).map(({ kind, owner }) => `${kind} ${owner}`));
  return {
    /** What couldn't be compared, and what to do about it. */
    problems,
    /** Things without a project. Look at each before you delete it. */
    unknown: things.filter((thing) => !isKnown(thing)),
    /** `converge` brings these back, except the data. */
    missing: projects.flatMap(({ id, name, wanted }) => {
      const things = needed.filter((kind) => !known.has(`${kind} ${id}`));
      return wanted.state === "online" && things.length && !isBehind.has(id)
        ? [{ id, name, things }]
        : [];
    }),
    /** Projects that are something else than is wanted, with what they are. */
    behind,
    mismatched,
    previews,
  };
});
export type Reconciled = Effect.Success<ReturnType<typeof reconcile>>;
