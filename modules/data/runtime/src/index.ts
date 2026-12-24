import { Media } from "@pakshi/media-service";
import {
  Database,
  defineModule,
  InvalidRelease,
  operation,
  Site,
  type JsonObject,
} from "@pakshi/runtime";
import { prepareSchema, settleSchema } from "@repo/collections";
import { PublishedEntries } from "@repo/content-contract";
import {
  checkCollections,
  CommitResult,
  CountInput,
  DataOptions,
  GetInput,
  ListInput,
  Operations,
  RecordPage,
  StoredRecord,
} from "@repo/data-contract";
import { eq } from "drizzle-orm";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { commit } from "./commit.js";
import { mediaUses } from "./files.js";
import { recordPages } from "./pages.js";
import { complete, countRecords, findTable, listRecords } from "./queries.js";
import type { Row } from "./records.js";
import { layout, migrations, openTables } from "./tables.js";

export default defineModule({
  name: "data",
  options: DataOptions,
  migrations,
  // A site that deletes its last collection no longer has this module.
  whenDropped: { collections: {}, published: [] },
  permissions: {
    manage: {
      label: { en: "Manage records", fr: "Gérer les dossiers" },
      help: {
        en: "Add and edit records, and run the site's own actions.",
        fr: "Ajouter et modifier des dossiers, et lancer les actions du site.",
      },
    },
    delete: {
      label: { en: "Delete records", fr: "Supprimer les dossiers" },
      help: {
        en: "Delete a record for good, as when someone asks to have their data removed.",
        fr: "Supprimer définitivement un dossier, par exemple à la demande d'une personne concernée.",
      },
      needs: "manage",
    },
  },
  make: Effect.fnUntraced(function* (options) {
    const database = yield* Database;
    const site = yield* Site;
    const published = yield* Effect.serviceOption(PublishedEntries);
    const media = Option.getOrUndefined(yield* Effect.serviceOption(Media));
    const tables = yield* Effect.try({
      try: () => {
        checkCollections(options, media !== undefined);
        return openTables(options);
      },
      catch: (error) =>
        new InvalidRelease({
          message: error instanceof Error ? error.message : "Check the site's collections.",
        }),
    });

    media?.uses(mediaUses(database, tables, options));

    const get = Effect.fnUntraced(function* ({ collection, id, include }: GetInput) {
      const target = yield* findTable(tables, collection);
      const rows: readonly Row[] = yield* database.run(
        database.db.select().from(target.table).where(eq(target.table.id, id)),
      );
      const [record = null] = yield* complete(database, tables, target, rows, {
        include,
        published,
      });
      return record;
    });
    const list = (input: ListInput) => listRecords(database, tables, input, published);

    return {
      prepare({ hides, live, shown }) {
        const read = (earlier: JsonObject | undefined) =>
          Option.toArray(Option.map(Schema.decodeUnknownOption(DataOptions)(earlier), openTables));
        const [running] = read(live);
        return prepareSchema(database, tables, layout(tables), {
          hides,
          live: running,
          shown: shown.flatMap(read),
        });
      },
      settle: Effect.fnUntraced(function* () {
        const { hidden = [], shown = [] } = Object.groupBy(tables, ([name]) =>
          options.collections[name]?.internal ? "hidden" : "shown",
        );
        // Staff cannot change internal records, so what is wrong with them is for the operator.
        const internal = yield* settleSchema(database, new Map(hidden), layout(tables)).pipe(
          Effect.mapError(({ message }) => new Error(message)),
          Effect.exit,
        );
        yield* settleSchema(database, new Map(shown), layout(tables));
        yield* internal;
      }),
      site: {
        get: operation(GetInput, Schema.NullOr(StoredRecord), get),
        list: operation(ListInput, RecordPage, list),
        count: operation(CountInput, Schema.Int, (input) => countRecords(database, tables, input)),
        commit: operation(Operations, CommitResult, (operations) =>
          commit(database, tables, operations, published, media),
        ),
      },
      studio: recordPages(options, {
        get: (collection, id) => get({ collection, id }),
        list,
        commit: (change) => commit(database, tables, [change], published, media),
        published,
        site,
      }),
    };
  }),
});
