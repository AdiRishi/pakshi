import { Account, Cloudflare, listDatabases, listVectors } from "@repo/deploy/shared";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SchemaTransformation from "effect/SchemaTransformation";

import { listClockProjects, listDomains } from "./account/directory.ts";
import { listHostnames } from "./account/hostnames.ts";
import { listScripts } from "./account/scripts.ts";
import { listFolderOwners } from "./builds/store.ts";
import { listClaims } from "./claims.ts";
import { readOwner, readSiteLabel, readSiteMark } from "./deploy/labels.ts";
import { type Seen, seenIn } from "./deploy/look.ts";
import { addressOf } from "./deploy/preview.ts";
import type { Wanted } from "./deploy/step.ts";
import { nameInMark, Platform, type Project, searchEnding } from "./platform.ts";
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
    path: `/accounts/${id}/r2/buckets`,
    query: { name_contains: prefix, per_page: "1000" },
    answer: Buckets,
  });
  return found.map(({ name }) => name);
});

type Kind =
  | "site"
  /** Only keeps the name and the secrets of a site that isn't online. */
  | "placeholder"
  | "runtime"
  | "site candidate"
  | "runtime candidate"
  /** Its name starts with that of the project. */
  | "preview"
  | "database"
  | "bucket"
  | "search database"
  | "search index"
  /** Its folder in the bucket with all builds. */
  | "builds"
  /** Its repository in Cloudflare Artifacts. */
  | "source"
  | "clock"
  /** Leads visitors to a project. */
  | "domain"
  /** Cloudflare for SaaS has it in the zone, and it can cost money. */
  | "hostname"
  /** Keeps a domain from all other projects. */
  | "domain claim";
/** These have the project's ID in their name. */
const data: ReadonlySet<Kind> = new Set(["database", "bucket", "search database", "search index"]);
/** And these have the project's name. */
const named: ReadonlySet<Kind> = new Set([
  "site",
  "placeholder",
  "runtime",
  "site candidate",
  "runtime candidate",
  "clock",
]);

/** Something in Cloudflare. `owner` is a project's ID, as far as Cloudflare knows it. */
export interface Thing {
  readonly kind: Kind;
  readonly name: string;
  readonly owner: string | null;
}

/** What each project that is online has. Only its build says whether it needs a search. */
const needed = ["site", "runtime", "database", "bucket", "clock"] as const;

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

/**
 * Compares Cloudflare with the records of the Cloud site, which can be older after a restore. It
 * changes nothing.
 */
export const reconcile = Effect.fn("reconcile")(function* (
  projects: readonly (Project & { readonly wanted: Wanted })[],
) {
  const platform = yield* Platform;
  const start = `${platform.prefix}-`;
  const scripts = (kind: Kind, found: Effect.Success<ReturnType<typeof listScripts>>) =>
    found.map(({ name, tags }): Thing => ({ kind, name, owner: readOwner(tags)?.project ?? null }));
  const previewScripts = yield* listScripts(platform.previews);
  const previews = new Map<string | null, string>();
  for (const { name, tags } of previewScripts)
    previews.set(readOwner(tags)?.project ?? null, yield* addressOf(name));
  const sites = (yield* listScripts(platform.sites)).map((script) => {
    const owner = readOwner(script.tags)?.project ?? null;
    const preview = previews.get(owner) ?? null;
    const seen = seenIn(readSiteLabel(script.tags), readSiteMark(script.tags), preview);
    return { ...script, owner, seen };
  });
  const ownerOf = (data: string) => (data.startsWith(start) ? data.slice(start.length) : null);
  // One token can miss this permission alone, and everything else can still be compared.
  const sources = yield* listSourceOwners.pipe(
    Effect.map((ids) => ({ ids, problems: [] })),
    Effect.catchTag("PermissionMissing", ({ message }) =>
      Effect.succeed({ ids: [], problems: [message] }),
    ),
  );
  const byName = new Map(projects.map((project) => [project.name, project]));
  const claims = yield* listClaims;
  const claimed = (kind: Kind, hostnames: Iterable<string>) =>
    Array.from(hostnames, (name): Thing => ({ kind, name, owner: claims.get(name) ?? null }));
  const found = yield* Effect.all(
    [
      Effect.succeed([
        ...scripts(
          "site",
          sites.filter(({ seen }) => seen.live),
        ),
        ...scripts(
          "placeholder",
          sites.filter(({ seen }) => !seen.live),
        ),
      ]),
      Effect.map(listScripts(platform.runtimes), (found) => scripts("runtime", found)),
      Effect.map(listScripts(platform.siteCandidates), (found) => scripts("site candidate", found)),
      Effect.map(listScripts(platform.runtimeCandidates), (found) =>
        scripts("runtime candidate", found),
      ),
      Effect.succeed(scripts("preview", previewScripts)),
      Effect.map(listDatabases(start), (databases) =>
        databases.map(({ name }): Thing => {
          const isSearch = name.endsWith(searchEnding);
          return {
            kind: isSearch ? "search database" : "database",
            name,
            owner: ownerOf(isSearch ? name.slice(0, -searchEnding.length) : name),
          };
        }),
      ),
      Effect.map(listBuckets(start), (names) =>
        names
          .filter((name) => name !== platform.builds)
          .map((name): Thing => ({ kind: "bucket", name, owner: ownerOf(name) })),
      ),
      Effect.map(listVectors, (indexes) =>
        indexes.map(({ name, description = "" }): Thing => ({
          kind: "search index",
          name,
          owner: ownerOf(nameInMark(description) ?? ""),
        })),
      ),
      Effect.map(listClockProjects, (names) =>
        names.map((name): Thing => ({ kind: "clock", name, owner: byName.get(name)?.id ?? null })),
      ),
      Effect.map(listFolderOwners, (ids) =>
        ids.map((id): Thing => ({ kind: "builds", name: id, owner: id })),
      ),
      Effect.succeed(sources.ids.map((id): Thing => ({ kind: "source", name: id, owner: id }))),
      Effect.map(listDomains, (hostnames) => claimed("domain", hostnames)),
      Effect.map(
        platform.domainsZone === null ? Effect.succeed([]) : listHostnames(platform.domainsZone),
        (hostnames) => claimed("hostname", hostnames),
      ),
      Effect.succeed(claimed("domain claim", claims.keys())),
    ],
    { concurrency: 4 },
  );
  // The filters of Cloudflare's lists also find names that only have the start somewhere in them.
  const things = found.flat().filter(({ kind, owner }) => owner !== null || !data.has(kind));
  const byId = new Map(projects.map((project) => [project.id, project]));
  const isKnown = ({ kind, name, owner }: Thing) => {
    const project = owner === null ? undefined : byId.get(owner);
    return !!project && (!named.has(kind) || project.name === name);
  };
  const seenOf = new Map(sites.map(({ owner, seen }) => [owner, seen]));
  const behind = projects.flatMap(({ id, name, wanted }) => {
    const seen = seenOf.get(id);
    // One that never was online only misses its site.
    const isNew = !seen || (!seen.live && !seen.known && wanted.state === "online");
    return isNew || isAsWanted(wanted, seen) ? [] : [{ id, name, seen }];
  });
  const isBehind = new Set(behind.map(({ id }) => id));
  const known = new Set(things.filter(isKnown).map(({ kind, owner }) => `${kind} ${owner}`));
  return {
    /** What couldn't be compared, and what to do about it. */
    problems: sources.problems,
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
    /** The address of each preview. */
    previews: projects.flatMap(({ id }) => {
      const address = previews.get(id);
      return address === undefined ? [] : [{ id, address }];
    }),
  };
});
export type Reconciled = Effect.Success<ReturnType<typeof reconcile>>;
