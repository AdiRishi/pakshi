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
import { prepareSchema, settleSchema } from "@repo/collections";
import { PublishedEntries } from "@repo/content-contract";
import {
  ActionReply,
  ActionResult,
  checkCollections,
  CommitResult,
  CountInput,
  DataOptions,
  EntriesInput,
  EntryTitle,
  GetInput,
  Key,
  ListInput,
  Operations,
  RecordPage,
  StaffAction,
  StoredRecord,
} from "@repo/data-contract";
import { Fields, Label, validateValues, withDefaults, type Values } from "@repo/fields";
import { eq } from "drizzle-orm";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { commit } from "./commit.js";
import { complete, countRecords, findTable, listRecords } from "./queries.js";
import type { Row } from "./records.js";
import { layout, migrations, openTables } from "./tables.js";

/** An action can run without asking staff anything. */
const EmptyInput = Schema.Struct({});
const Collections = Schema.Array(
  Schema.Struct({
    name: Schema.String,
    label: Label,
    fields: Fields,
    actions: Schema.Array(
      Schema.Struct({
        name: Schema.String,
        label: Label,
        record: Schema.Boolean,
        input: Schema.Union([Fields, EmptyInput]),
      }),
    ),
  }),
);

const StaffCreate = Schema.Struct({
  collection: Schema.String,
  key: Key,
  values: Schema.JsonObject,
});
const StaffUpdate = Schema.Struct({
  collection: Schema.String,
  id: Schema.NonEmptyString,
  version: Schema.String,
  changes: Schema.JsonObject,
});
const StaffDelete = Schema.Struct({
  collection: Schema.String,
  id: Schema.NonEmptyString,
  version: Schema.String,
});

export default defineModule({
  name: "data",
  options: DataOptions,
  migrations,
  permissions: { manage: { label: "Manage records" }, delete: { label: "Delete records" } },
  make: Effect.fnUntraced(function* (options) {
    const database = yield* Database;
    const site = yield* Site;
    const published = yield* Effect.serviceOption(PublishedEntries);
    const tables = yield* Effect.try({
      try: () => {
        checkCollections(options);
        return openTables(options);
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
      const [record = null] = yield* complete(database, tables, target, rows, {
        include,
        published,
      });
      return record;
    });
    const list = (input: ListInput) => listRecords(database, tables, input, published);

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
      key,
      input,
    }: StaffAction): Effect.fn.Return<ActionResult, Error, InvocationServices> {
      yield* findTable(tables, collection);
      const declared = options.collections[collection]?.actions?.[action];
      if (!declared) return yield* new InvalidInput({ message: `Unknown action "${action}".` });
      const fields = declared.input ?? {};
      const values = withDefaults(fields, input);
      const errors = validateValues(fields, values, true);
      if (Object.keys(errors).length) return { status: "invalid", errors };
      let record: StoredRecord | null = null;
      if (declared.record !== false) {
        if (id === undefined || version === undefined)
          return yield* new InvalidInput({
            message: `The action "${action}" starts from a record. Send its id and version.`,
          });
        record = yield* get({ collection, id });
        if (!record) return { status: "missing" };
        if (record.version !== version) return { status: "conflict" };
      }
      const { staff } = yield* Caller;
      return yield* site
        .call(`action:${collection}.${action}`, {
          staff: staff && { id: staff.id, email: staff.email, owner: staff.owner },
          record,
          key,
          input: values,
        })
        .pipe(
          Effect.flatMap(Schema.decodeUnknownEffect(ActionReply)),
          Effect.catchTag("SiteError", ({ message }) =>
            Effect.succeed({ status: "refused", message } as const),
          ),
        );
    });

    /** Staff may choose a published entry without access to Content, so they see only its title. */
    const entries = Effect.fnUntraced(function* ({ collection, ids, search = "" }: EntriesInput) {
      if (Option.isNone(published) || !options.published.includes(collection))
        return yield* new InvalidInput({
          message: `The site publishes no collection called "${collection}".`,
        });
      return yield* published.value.titles(collection, ids ? { ids } : { search });
    });

    return {
      prepare({ hides, live }) {
        const running = Option.map(Schema.decodeUnknownOption(DataOptions)(live), openTables);
        return prepareSchema(database, tables, layout(tables), {
          hides,
          live: Option.getOrUndefined(running),
        });
      },
      settle: () => settleSchema(database, tables, layout(tables)),
      site: {
        get: operation(GetInput, Schema.NullOr(StoredRecord), get),
        list: operation(ListInput, RecordPage, list),
        count: operation(CountInput, Schema.Int, (input) => countRecords(database, tables, input)),
        commit: operation(Operations, CommitResult, (operations) =>
          commit(database, tables, operations, published),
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
                  actions: Object.entries(actions).map(
                    ([action, { label, record = true, input = {} }]) => ({
                      name: action,
                      label,
                      record,
                      input,
                    }),
                  ),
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
          run: Effect.fnUntraced(function* ({ collection, key, values }) {
            return (
              (yield* readOnly(collection, values)) ??
              (yield* commit(
                database,
                tables,
                [{ type: "create", collection, id: crypto.randomUUID(), key, values }],
                published,
              ))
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
              (yield* commit(
                database,
                tables,
                [{ type: "update", collection, id, ifVersion: version, changes }],
                published,
              ))
            );
          }),
        }),
        delete: staffOperation({
          permission: "delete",
          input: StaffDelete,
          output: CommitResult,
          run: ({ collection, id, version }) =>
            commit(
              database,
              tables,
              [{ type: "delete", collection, id, ifVersion: version }],
              published,
            ),
        }),
        action: staffOperation({
          permission: "manage",
          input: StaffAction,
          output: ActionResult,
          run: act,
        }),
        entries: staffOperation({
          permission: "manage",
          input: EntriesInput,
          output: Schema.Array(EntryTitle),
          run: entries,
        }),
      },
    };
  }),
});
