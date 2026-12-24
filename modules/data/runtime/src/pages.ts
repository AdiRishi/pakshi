import {
  action,
  Caller,
  group,
  InvalidInput,
  page,
  type Site,
  type StudioPage,
} from "@pakshi/runtime";
import {
  ActionReply,
  type CommitResult,
  type DataCollection,
  type DataOptions,
  type ListInput,
  type Operation,
  type RecordPage,
  type StoredRecord,
} from "@repo/data-contract";
import {
  isScalar,
  matches,
  readableName,
  shownFields,
  titleField,
  type Field,
  type Fields,
  type Values,
} from "@repo/fields";
import type { Label, Row, SaveResult, Title, TitlesQuery } from "@repo/studio-contract/site";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

import type { Published } from "./queries.js";

interface Records {
  readonly get: (collection: string, id: string) => Effect.Effect<StoredRecord | null, Error>;
  readonly list: (input: ListInput) => Effect.Effect<RecordPage, Error>;
  readonly commit: (operation: Operation) => Effect.Effect<CommitResult, Error>;
  readonly published: Published;
  readonly site: Site["Service"];
}

/** A page shows the IDs behind a reference under the field's own name. */
function toRow(fields: Fields, record: StoredRecord): Row {
  const references = Object.entries(fields).flatMap(([name, field]) =>
    field.type === "reference"
      ? [[name, record[name + (field.many ? "Ids" : "Id")] ?? null] as const]
      : [],
  );
  return { ...record, ...Object.fromEntries(references) };
}

function saved(fields: Fields, result: CommitResult): SaveResult {
  switch (result.status) {
    case "saved":
      return { status: "saved", ...(result.record && { row: toRow(fields, result.record) }) };
    case "exists": {
      const { createdAt, updatedAt } = result.record;
      const row = toRow(fields, result.record);
      return { status: "exists", row, changed: createdAt !== updatedAt };
    }
    case "invalid":
      return { status: "invalid", errors: result.errors };
    case "duplicate":
      return { status: "duplicate", fields: result.fields };
    case "missing":
      return { status: "missing" };
    case "conflict":
    case "unmet":
    case "referenced":
      return { status: "conflict" };
  }
}

const canFollow = (field: Field) =>
  isScalar(field) && field.type !== "reference" && field.type !== "media";

const needsVersion = (version: string | undefined) =>
  version === undefined
    ? new InvalidInput({ message: "Send the version of the record that staff saw." })
    : Effect.succeed(version);

/** The record browser: one page for each collection, with the site's own actions. */
export function recordPages({ collections, published: entries }: DataOptions, records: Records) {
  const shown = Object.fromEntries(
    Object.entries(collections).filter(([, { internal }]) => !internal),
  );
  const labelOf = (name: string): Label => collections[name]?.label ?? readableName(name);

  /** Staff may choose a published entry without access to Content, so they see only its title. */
  const titles = Effect.fnUntraced(function* ({
    collection,
    ids,
    search = "",
  }: TitlesQuery): Effect.fn.Return<readonly Title[], Error> {
    const target = shown[collection];
    if (!target) {
      if (Option.isNone(records.published) || !entries.includes(collection))
        return yield* new InvalidInput({ message: `The site has no "${collection}" collection.` });
      return yield* records.published.value.titles(collection, ids ? { ids } : { search });
    }
    const named = titleField(target.fields);
    const { items } = yield* records.list({
      collection,
      limit: 50,
      ...(ids && { where: { id: { in: ids } } }),
      ...(!ids && named && search && { where: { [named]: { contains: search } } }),
      ...(named && { orderBy: { [named]: "asc" } }),
    });
    return items.map((record) => {
      const title = named && record[named];
      return { id: record.id, title: Predicate.isString(title) && title ? title : record.id };
    });
  });

  function actionsOf(collection: string, { actions = {} }: DataCollection) {
    const run = Effect.fnUntraced(function* (
      name: string,
      record: StoredRecord | null,
      call: { readonly key: string; readonly input: Values },
    ) {
      const { staff } = yield* Caller;
      return yield* records.site
        .call(`action:${collection}.${name}`, {
          staff: staff && { id: staff.id, email: staff.email, owner: staff.owner },
          record,
          key: call.key,
          input: call.input,
        })
        .pipe(
          Effect.flatMap(Schema.decodeUnknownEffect(ActionReply)),
          Effect.catchTag("SiteError", ({ message }) =>
            Effect.succeed({ status: "refused", message } as const),
          ),
        );
    });
    return Object.fromEntries(
      Object.entries(actions).map(([name, { record: fromRecord = true, ...shown }]) => [
        name,
        fromRecord
          ? action({
              ...shown,
              run: Effect.fnUntraced(function* ({ id, version, key, input }) {
                const seen = yield* needsVersion(version);
                const record = yield* records.get(collection, id);
                if (!record) return { status: "missing" } as const;
                if (record.version !== seen) return { status: "conflict" } as const;
                // Another release can have offered it, or a staff app that ignores the condition.
                if (shown.when && !matches(shown.when, record))
                  return { status: "conflict" } as const;
                return yield* run(name, record, { key, input });
              }),
            })
          : action({ ...shown, record: false, run: (call) => run(name, null, call) }),
      ]),
    );
  }

  function pageOf(collection: string, definition: DataCollection): StudioPage<"manage" | "delete"> {
    const fields = shownFields(definition.fields);
    return page(collection, {
      label: labelOf(collection),
      permission: "manage",
      fields,
      filters: ["id", "createdAt", "updatedAt", ...Object.keys(fields)],
      sorts: [
        "createdAt",
        "updatedAt",
        ...Object.entries(fields).flatMap(([name, field]) => (canFollow(field) ? [name] : [])),
      ],
      ...(definition.orderBy && { orderBy: definition.orderBy }),
      list: (query) =>
        Effect.map(records.list({ ...query, collection }), ({ items, nextCursor }) => ({
          items: items.map((record) => toRow(fields, record)),
          nextCursor,
        })),
      titles,
      create: ({ key, values }) =>
        Effect.map(
          records.commit({ type: "create", collection, id: crypto.randomUUID(), key, values }),
          (result) => saved(fields, result),
        ),
      update: Effect.fnUntraced(function* ({ id, version, changes }) {
        const ifVersion = yield* needsVersion(version);
        return saved(
          fields,
          yield* records.commit({ type: "update", collection, id, ifVersion, changes }),
        );
      }),
      delete: {
        permission: "delete",
        run: Effect.fnUntraced(function* ({ id, version }) {
          const ifVersion = yield* needsVersion(version);
          const result = yield* records.commit({ type: "delete", collection, id, ifVersion });
          if (result.status === "saved") return { status: "deleted" } as const;
          if (result.status === "missing") return { status: "missing" } as const;
          if (result.status !== "referenced") return { status: "conflict" } as const;
          const { by } = result;
          return {
            status: "referenced",
            ...(by !== undefined && shown[by] && { by: labelOf(by) }),
          } as const;
        }),
      },
      actions: actionsOf(collection, definition),
    });
  }

  return [
    group(
      "records",
      { label: { en: "Records", fr: "Dossiers" }, icon: "clipboard" },
      Object.entries(shown).map(([name, definition]) => pageOf(name, definition)),
    ),
  ];
}
