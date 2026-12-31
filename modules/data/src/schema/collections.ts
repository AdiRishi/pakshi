import { RecordSelection } from "@repo/accounts";
import type { SiteDefinition } from "@repo/definition";
import {
  ActivityRecords,
  Call,
  Database,
  loadRelease,
  Refusal,
  type Release,
  releaseIdentity,
  rowsOf,
} from "@repo/module/runtime";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import type { SqlError } from "effect/sql/SqlError";

import { linkedIds } from "../reading/scope.ts";
import { activityRecords } from "../studio/activity.ts";
import {
  collectionOf,
  isForStaff,
  forStaffOf,
  openCollection,
  type Collection,
  type ShownCollection,
} from "./layout.ts";
import { topLevel } from "./paths.ts";

export type SiteCollections = ReadonlyMap<string, Collection>;
export type ShownCollections = ReadonlyMap<string, ShownCollection>;

export interface LiveLayout {
  readonly collections: SiteCollections;
  readonly languages: SiteDefinition["languages"];
}

const readKept = rowsOf(
  Schema.Struct({
    table_name: Schema.String,
    key: Schema.String,
    place: Schema.Literals(["column", "more"]),
  }),
);

/** The tables with approved records of the collections that this release asks no approval for, by name. */
export type LeftApproved = ReadonlyMap<string, string>;
const readTables = rowsOf(Schema.Struct({ name: Schema.String }));
/**
 * An approved table stays for as long as a stored release needs it. The live release doesn't know it
 * then, and still has to take out of it what is deleted.
 */
export const leftApproved = Effect.fnUntraced(function* (collections: SiteCollections) {
  const { sql } = yield* Database;
  const tables = yield* readTables(sql`SELECT name FROM sqlite_schema
    WHERE type = 'table' AND name GLOB 'approved_*'`);
  const left = tables.map(({ name: table }) => [collectionOf(table).name, table] as const);
  return new Map(left.filter(([name]) => !collections.get(name)?.approved)) satisfies LeftApproved;
});

/** Where the values are whose fields have a column type. The rest are always in `more`. */
export const readPlaces = Effect.gen(function* () {
  const { sql } = yield* Database;
  const rows = yield* readKept(
    sql`SELECT table_name, key, place FROM pakshi_columns WHERE ${sql.literal(topLevel)}`,
  );
  return new Map(rows.map((row) => [`${row.table_name} ${row.key}`, row.place]));
});

export const openCollections = (
  { collections, languages }: SiteDefinition,
  placeOf: Parameters<typeof openCollection>[2],
): SiteCollections =>
  new Map(
    Object.entries(collections).map(([name, definition]) => [
      name,
      openCollection(name, definition, placeOf, languages[0]),
    ]),
  );

/**
 * The collections of the release that the caller sees.
 *
 * @effect-expect-leaking Call
 */
export class Collections extends Context.Service<
  Collections,
  {
    /**
     * The collections as the site wrote them. Every write takes these, and so does every rule and
     * filter of the site and everything that its own code reads.
     */
    readonly all: Effect.Effect<SiteCollections, SqlError, Call>;
    /** The live collections when a different release is writing. */
    readonly liveForWrite: Effect.Effect<LiveLayout | undefined, SqlError, Call>;
    /**
     * The same for what a person on the staff reads: an answer to Studio, or an email to them. A
     * collection or a field with `staff: "hidden"` isn't in them, so no list, title, filter, search,
     * choice, download or email can bring what it holds. Nothing else takes these.
     */
    readonly forStaff: Effect.Effect<ShownCollections, SqlError, Call>;
  }
>()("@repo/data/Collections") {
  static readonly all = Collections.use(({ all }) => all);
  static readonly liveForWrite = Collections.use(({ liveForWrite }) => liveForWrite);
  static readonly forStaff = Collections.use(({ forStaff }) => forStaff);

  static readonly layer = Layer.effectContext(
    Effect.gen(function* () {
      const database = yield* Database;
      const known = new WeakMap<SiteDefinition, SiteCollections>();
      const shown = new WeakMap<SiteDefinition, ShownCollections>();
      const open = Effect.fnUntraced(function* (release: Release) {
        const opened = known.get(release.definition);
        if (opened) return opened;
        const places = yield* readPlaces;
        const collections = openCollections(release.definition, (table, key) => {
          const place = places.get(`${table} ${key}`);
          if (!place) throw new Error(`Release ${release.number} was never prepared: ${key}`);
          return place;
        });
        known.set(release.definition, collections);
        return collections;
      });
      const all = Effect.flatMap(Call, ({ release }) => open(release)).pipe(
        Effect.provideService(Database, database),
      );
      let current: (LiveLayout & { number: number; preparedAt: number }) | undefined;
      const service = Collections.of({
        all,
        liveForWrite: Effect.gen(function* () {
          const live = yield* releaseIdentity("live");
          if (!live || live.number === (yield* Call).release.number) return undefined;
          if (current?.number === live.number && current.preparedAt === live.prepared_at)
            return current;
          const release = yield* loadRelease(live.number);
          current = {
            number: live.number,
            preparedAt: live.prepared_at,
            collections: yield* open(release),
            languages: release.definition.languages,
          };
          return current;
        }).pipe(Effect.provideService(Database, database)),
        forStaff: Effect.gen(function* () {
          const { release } = yield* Call;
          const opened = shown.get(release.definition);
          if (opened) return opened;
          const collections = new Map(
            [...(yield* all)].flatMap(([name, collection]) =>
              isForStaff(collection.definition) ? [[name, forStaffOf(collection)]] : [],
            ),
          );
          shown.set(release.definition, collections);
          return collections;
        }),
      });
      const select = Effect.fnUntraced(function* (name: string, kind?: "grants") {
        const target = (yield* all).get(name);
        if (!target) return yield* Effect.die(new Error(`Missing collection ${name}`));
        return linkedIds(target, yield* Call, kind);
      });
      const histories = new WeakMap<SiteDefinition, ReturnType<typeof activityRecords>>();
      return Context.make(Collections, service).pipe(
        Context.add(RecordSelection, select),
        Context.add(
          ActivityRecords,
          Effect.gen(function* () {
            const { definition } = (yield* Call).release;
            const cached = histories.get(definition);
            if (cached) return cached;
            const history = activityRecords(yield* service.forStaff, definition);
            histories.set(definition, history);
            return history;
          }),
        ),
      );
    }),
  );
}

export const findCollection = Effect.fnUntraced(function* (name: string) {
  const all = yield* Collections.all;
  const collection = all.get(name);
  if (collection) return collection;
  return yield* new Refusal({
    code: "invalid",
    message: `There is no collection "${name}". The site has ${[...all.keys()].join(", ")}.`,
  });
});
