import { Account, call, Cloudflare } from "@repo/deploy/shared";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SchemaTransformation from "effect/SchemaTransformation";

import { listClockProjects } from "./account/directory.ts";
import { listScripts } from "./account/scripts.ts";
import { readOwner } from "./deploy/labels.ts";
import { Platform, type Project } from "./platform.ts";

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

type Kind = "site" | "runtime" | "candidate" | "database" | "bucket" | "clock";

/** Something in Cloudflare. `owner` is a project's ID, as far as Cloudflare knows it. */
export interface Thing {
  readonly kind: Kind;
  readonly name: string;
  readonly owner: string | null;
}

/** What each project that is online has. */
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
  const data = (kind: Kind, names: readonly string[]) =>
    names
      .filter((name) => name.startsWith(start))
      .map((name): Thing => ({ kind, name, owner: name.slice(start.length) }));
  const byName = new Map(projects.map((project) => [project.name, project]));
  const found = yield* Effect.all(
    [
      scripts("site", platform.sites),
      scripts("runtime", platform.runtimes),
      scripts("candidate", platform.siteCandidates),
      scripts("candidate", platform.runtimeCandidates),
      Effect.map(listDatabases(start), (names) => data("database", names)),
      Effect.map(listBuckets(start), (names) =>
        data(
          "bucket",
          names.filter((name) => name !== platform.builds),
        ),
      ),
      Effect.map(listClockProjects, (names) =>
        names.map((name): Thing => ({ kind: "clock", name, owner: byName.get(name)?.id ?? null })),
      ),
    ],
    { concurrency: 4 },
  );
  const things = found.flat();
  const byId = new Map(projects.map((project) => [project.id, project]));
  const isKnown = ({ kind, name, owner }: Thing) => {
    const project = owner === null ? undefined : byId.get(owner);
    return !!project && (kind === "database" || kind === "bucket" || project.name === name);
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
