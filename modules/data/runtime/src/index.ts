import {
  Caller,
  Database,
  defineModule,
  InvalidInput,
  InvalidRelease,
  operation,
  Site,
  staffOperation,
  type InvocationServices,
} from "@pakshi/runtime";
import {
  ActionReply,
  ActionResult,
  checkCollections,
  CommitResult,
  CountInput,
  DataOptions,
  GetInput,
  ListInput,
  Operations,
  RecordPage,
  StaffAction,
  StoredRecord,
} from "@repo/data-contract";
import { Fields, validateValues, withDefaults, type Values } from "@repo/fields";
import { eq } from "drizzle-orm";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { commit } from "./commit.js";
import { complete, countRecords, findTable, listRecords } from "./queries.js";
import type { Row } from "./records.js";
import { prepareSchema } from "./schema.js";
import { buildTables, migrations } from "./tables.js";

/** An action can run without asking staff anything. */
const EmptyInput = Schema.Struct({});
const Collections = Schema.Array(
  Schema.Struct({
    name: Schema.String,
    label: Schema.String,
    fields: Fields,
    actions: Schema.Array(
      Schema.Struct({
        name: Schema.String,
        label: Schema.String,
        input: Schema.Union([Fields, EmptyInput]),
      }),
    ),
  }),
);

const StaffCreate = Schema.Struct({ collection: Schema.String, values: Schema.JsonObject });
const StaffUpdate = Schema.Struct({
  collection: Schema.String,
  id: Schema.NonEmptyString,
  version: Schema.String,
  changes: Schema.JsonObject,
});

export default defineModule({
  name: "data",
  options: DataOptions,
  migrations,
  permissions: { manage: { label: "Manage records" } },
  make: Effect.fnUntraced(function* (options) {
    const database = yield* Database;
    const site = yield* Site;
    const tables = yield* Effect.try({
      try: () => {
        checkCollections(options);
        return buildTables(options);
      },
      catch: (error) =>
        new InvalidRelease({
          message: error instanceof Error ? error.message : "Check the site's collections.",
        }),
    });

    const get = Effect.fnUntraced(function* ({ collection, id, include }: GetInput) {
      const target = yield* findTable(tables, collection);
      const rows: readonly Row[] = yield* database.run(
        database.db.select().from(target.table).where(eq(target.table.id, id)),
      );
      const [record = null] = yield* complete(database, tables, target, rows, include);
      return record;
    });
    const list = (input: ListInput) => listRecords(database, tables, input);

    /** Staff cannot set a field that only the site's own code may change. */
    const readOnly = Effect.fnUntraced(function* (collection: string, values: Values) {
      const { fields } = yield* findTable(tables, collection);
      const errors = Object.fromEntries(
        Object.keys(values).flatMap((name) => (fields[name]?.readOnly ? [[name, "readOnly"]] : [])),
      );
      return Object.keys(errors).length
        ? ({ status: "invalid", operation: 0, errors } as const)
        : null;
    });

    const act = Effect.fnUntraced(function* ({
      collection,
      action,
      id,
      version,
      input,
    }: StaffAction): Effect.fn.Return<ActionResult, Error, InvocationServices> {
      const { definition } = yield* findTable(tables, collection);
      const declared = definition.actions?.[action];
      if (!declared) return yield* new InvalidInput({ message: `Unknown action "${action}".` });
      const fields = declared.input ?? {};
      const values = withDefaults(fields, input);
      const errors = validateValues(fields, values, true);
      if (Object.keys(errors).length) return { status: "invalid", errors };
      const record = yield* get({ collection, id });
      if (!record) return { status: "missing" };
      if (record.version !== version) return { status: "conflict" };
      const { staff } = yield* Caller;
      return yield* site
        .call(`action:${collection}.${action}`, {
          staff: staff && { ...staff },
          record,
          input: values,
        })
        .pipe(
          Effect.flatMap(Schema.decodeUnknownEffect(ActionReply)),
          Effect.catchTag("SiteError", ({ message }) =>
            Effect.succeed({ status: "refused", message } as const),
          ),
        );
    });

    return {
      prepare: ({ hides }) => prepareSchema(database, tables, hides),
      site: {
        get: operation(GetInput, Schema.NullOr(StoredRecord), get),
        list: operation(ListInput, RecordPage, list),
        count: operation(CountInput, Schema.Int, (input) => countRecords(database, tables, input)),
        commit: operation(Operations, CommitResult, (operations) =>
          commit(database, tables, operations),
        ),
      },
      staff: {
        collections: staffOperation({
          permission: "manage",
          input: Schema.Null,
          output: Collections,
          run: () =>
            Effect.succeed(
              Object.entries(options.collections).map(
                ([name, { label, fields, actions = {} }]) => ({
                  name,
                  label: label ?? name,
                  fields,
                  actions: Object.entries(actions).map(([action, { label, input = {} }]) => ({
                    name: action,
                    label,
                    input,
                  })),
                }),
              ),
            ),
        }),
        list: staffOperation({
          permission: "manage",
          input: ListInput,
          output: RecordPage,
          run: list,
        }),
        get: staffOperation({
          permission: "manage",
          input: GetInput,
          output: Schema.NullOr(StoredRecord),
          run: get,
        }),
        create: staffOperation({
          permission: "manage",
          input: StaffCreate,
          output: CommitResult,
          run: Effect.fnUntraced(function* ({ collection, values }) {
            return (
              (yield* readOnly(collection, values)) ??
              (yield* commit(database, tables, [
                { type: "create", collection, id: crypto.randomUUID(), values },
              ]))
            );
          }),
        }),
        update: staffOperation({
          permission: "manage",
          input: StaffUpdate,
          output: CommitResult,
          run: Effect.fnUntraced(function* ({ collection, id, version, changes }) {
            return (
              (yield* readOnly(collection, changes)) ??
              (yield* commit(database, tables, [
                { type: "update", collection, id, ifVersion: version, changes },
              ]))
            );
          }),
        }),
        action: staffOperation({
          permission: "manage",
          input: StaffAction,
          output: ActionResult,
          run: act,
        }),
      },
    };
  }),
});
