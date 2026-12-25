import { Account, call, Cloudflare, listVectors } from "@repo/deploy/shared";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SchemaTransformation from "effect/SchemaTransformation";

import { listClockProjects } from "./account/directory.ts";
import { listScripts } from "./account/scripts.ts";
import { readOwner } from "./deploy/labels.ts";
import { nameInMark, Platform, type Project, searchEnding } from "./platform.ts";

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

const pageSize = 1000;

/** Cloudflare gives this list by numbered pages. */
const listDatabases = Effect.fnUntraced(function* (prefix: string) {
  const { id } = yield* Account;
  const all: string[] = [];
  for (let page = 1; ; page += 1) {
    const found = yield* call({
      doing: "list the databases",
      permission: "D1: Edit",
      method: "GET",
      path: `/accounts/${id}/d1/database`,
      query: { name: prefix, page: String(page), per_page: String(pageSize) },
      answer: Schema.Array(Named),
    });
    all.push(...found.map(({ name }) => name));
    if (found.length < pageSize) return all;
  }
});

const listBuckets = Effect.fnUntraced(function* (prefix: string) {
  const { id } = yield* Account;
  const { list } = yield* Cloudflare;
  const found = yield* list({
    doing: "list the buckets",
    permission: "Workers R2 Storage: Edit",
    method: "GET",
    path: `/accounts/${id}/r2/buckets`,
    query: { name_contains: prefix, per_page: String(pageSize) },
    answer: Buckets,
  });
  return found.map(({ name }) => name);
});

type Kind =
  | "site"
  | "runtime"
  | "candidate"
  | "database"
  | "bucket"
  | "search database"
  | "search index"
  | "clock";
/** These have the project's ID in their name, and the others its name. */
const data: ReadonlySet<Kind> = new Set(["database", "bucket", "search database", "search index"]);

/** Something in Cloudflare. `owner` is a project's ID, as far as Cloudflare knows it. */
export interface Thing {
  readonly kind: Kind;
  readonly name: string;
  readonly owner: string | null;
}

/** What each project that is online has. Only its build says whether it needs a search. */
const needed = ["site", "runtime", "database", "bucket", "clock"] as const;

/**
 * Compares Cloudflare with the records of the Cloud site, which can be older after a restore. It
 * changes nothing.
 */
export const reconcile = Effect.fn("reconcile")(function* (
  projects: readonly (Project & { readonly online: boolean })[],
) {
  const platform = yield* Platform;
  const start = `${platform.prefix}-`;
  const scripts = (kind: Kind, namespace: string) =>
    Effect.map(listScripts(namespace), (found) =>
      found.map(({ name, tags }): Thing => ({
        kind,
        name,
        owner: readOwner(tags)?.project ?? null,
      })),
    );
  const ownerOf = (data: string) => (data.startsWith(start) ? data.slice(start.length) : null);
  const byName = new Map(projects.map((project) => [project.name, project]));
  const found = yield* Effect.all(
    [
      scripts("site", platform.sites),
      scripts("runtime", platform.runtimes),
      scripts("candidate", platform.siteCandidates),
      scripts("candidate", platform.runtimeCandidates),
      Effect.map(listDatabases(start), (names) =>
        names.map((name): Thing => {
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
    ],
    { concurrency: 4 },
  );
  // The filters of Cloudflare's lists also find names that only have the start somewhere in them.
  const things = found.flat().filter(({ kind, owner }) => owner !== null || !data.has(kind));
  const byId = new Map(projects.map((project) => [project.id, project]));
  const isKnown = ({ kind, name, owner }: Thing) => {
    const project = owner === null ? undefined : byId.get(owner);
    return !!project && (data.has(kind) || project.name === name);
  };
  const known = new Set(things.filter(isKnown).map(({ kind, owner }) => `${kind} ${owner}`));
  return {
    /** Things without a project. Look at each before you delete it. */
    unknown: things.filter((thing) => !isKnown(thing)),
    /** `converge` brings these back, except the data. */
    missing: projects.flatMap(({ id, name, online }) =>
      online
        ? needed.flatMap((kind) => (known.has(`${kind} ${id}`) ? [] : [{ kind, project: name }]))
        : [],
    ),
  };
});
