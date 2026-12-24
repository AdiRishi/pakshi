import { Media } from "@pakshi/media-service";
import {
  Database,
  decodeQuery,
  defineModule,
  Environment,
  exportRows,
  group,
  handleJob,
  InvalidRelease,
  Jobs,
  operation,
  Caller,
  Staff,
  screen,
  staffOperation,
  staffRequest,
  type ExportedList,
  type InvocationServices,
} from "@pakshi/runtime";
import {
  Change,
  checkContent,
  ContentOptions,
  Decision,
  Deletion,
  Draft,
  DraftPage,
  DraftQuery,
  Entry,
  Lookup,
  Page,
  PreviewGrant,
  PublishedEntries,
  Query,
  Restore,
  Revision,
  Schedule,
  SiteDeletion,
  StaffConfig,
  SiteWrite,
  Write,
} from "@repo/content-contract";
import { readableName, type Field } from "@repo/fields";
import { ExportView } from "@repo/studio-contract";
import { and, eq, exists, sql } from "drizzle-orm";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { openDeletion } from "./deletion.js";
import { listDrafts, listRevisions, titlesOf } from "./drafts.js";
import { openEditor, PublishScheduled, siteActor } from "./editor.js";
import { openPreviews } from "./previews.js";
import { openQueries } from "./queries.js";
import { prepareContent, settleContent } from "./release.js";
import { openStorage } from "./storage.js";
import { images, migrations, openTables } from "./tables.js";
import { fieldsVersion } from "./values.js";

const In = { collection: Schema.String };
const One = Schema.Struct({ ...In, id: Schema.NonEmptyString, locale: Schema.NonEmptyString });
/** Tells which fields the editor showed. A tab can load a newer draft while it shows old ones. */
const Shown = { ...In, fieldsVersion: Schema.String };
const Outdated = Schema.Struct({ status: Schema.Literal("changed") });
const outdated = { status: "changed" } as const;
const StaffChange = Schema.Union([...Change.members, Outdated]);
const Issued = Schema.Union([
  Schema.Struct({ status: Schema.Literal("issued"), ...PreviewGrant.fields }),
  Schema.Struct({ status: Schema.Literal("conflict") }),
  Outdated,
]);
const decodeExport = decodeQuery(
  Schema.Struct({
    ...In,
    locale: DraftQuery.fields.locale,
    q: DraftQuery.fields.q,
    ...ExportView.fields,
  }),
);
/** The underscore keeps this column apart from the fields of the site. */
const isPublished = {
  type: "boolean",
  label: { en: "Published", fr: "Publié" },
} as const satisfies Field;
const isToken = Schema.is(Schema.String.check(Schema.isUUID(4)));

const refusing = <A>(check: () => A) =>
  Effect.try({
    try: check,
    catch: (error) =>
      new InvalidRelease({
        message: error instanceof Error ? error.message : "Check the site's collections.",
      }),
  });

export default defineModule({
  name: "content",
  options: ContentOptions,
  provides: [PublishedEntries],
  migrations,
  permissions: {
    edit: {
      label: { en: "Edit content", fr: "Modifier le contenu" },
      help: {
        en: "Write entries and translations, and save drafts.",
        fr: "Écrire des fiches et des traductions, et enregistrer des brouillons.",
      },
      includes: ["media.browse"],
    },
    publish: {
      label: { en: "Publish content", fr: "Publier le contenu" },
      help: {
        en: "Put entries live, schedule them and withdraw them.",
        fr: "Mettre des fiches en ligne, les programmer et les retirer.",
      },
      includes: ["media.browse"],
    },
  },
  layer: (options) =>
    Layer.effect(
      PublishedEntries,
      Effect.gen(function* () {
        const tables = yield* refusing(() => openTables(options.collections));
        return openQueries(yield* Database, tables, options).published;
      }),
    ),
  make: Effect.fnUntraced(function* (options) {
    const database = yield* Database;
    const { db } = database;
    const media = Option.getOrUndefined(yield* Effect.serviceOption(Media));
    const { collections } = options;
    const tables = yield* refusing(() => {
      checkContent(options, media !== undefined);
      return openTables(collections);
    });
    media?.showWhile((image) =>
      exists(
        db
          .select({ found: sql`1` })
          .from(images)
          .where(and(eq(images.image, image))),
      ),
    );
    const storage = openStorage(database, tables);
    const editor = openEditor(database, storage, yield* Jobs, yield* Staff, media, options);
    const published = openQueries(database, tables, options);
    const previews = openPreviews(database, storage, yield* Environment, editor, published, media);
    const remove = openDeletion(database, storage, editor, options);
    const versions = new Map<string, string>();
    for (const [name, { fields }] of Object.entries(collections))
      versions.set(name, yield* fieldsVersion(fields));
    const config: StaffConfig = {
      ...options,
      collections: Object.fromEntries(
        Object.entries(collections).map(([name, definition]) => [
          name,
          { ...definition, fieldsVersion: versions.get(name) ?? "" },
        ]),
      ),
    };
    const drafts = Effect.fnUntraced(function* ({
      collection,
      ...query
    }: DraftQuery & { readonly collection: string }) {
      const fields = yield* editor.find(collection, query.locale);
      return yield* listDrafts(database, storage, collection, fields, query);
    });

    const titles = Effect.fnUntraced(function* ({
      collection,
      ids,
    }: {
      readonly collection: string;
      readonly ids: readonly string[];
    }) {
      const stored = yield* storage.find(collection);
      const fields = yield* editor.find(collection);
      return stored ? yield* titlesOf(database, stored, fields, ids, options.defaultLocale) : [];
    });
    /** The drafts as staff see them, and whether visitors see something of each. */
    const exportDrafts = Effect.fnUntraced(function* (request: Request) {
      const { collection, locale, q = "", language, timeZone } = yield* decodeExport(request);
      const fields = yield* editor.find(collection, locale);
      const list: ExportedList = {
        name: collection,
        fields: { ...fields, _published: isPublished },
        list: (part) =>
          Effect.map(drafts({ collection, locale, q, ...part }), ({ items, nextCursor }) => ({
            items: items.map(({ id, data, live, updatedAt }) => ({
              updatedAt: new Date(updatedAt).toISOString(),
              ...data,
              id,
              _published: live !== null,
            })),
            nextCursor,
          })),
        titles,
      };
      return yield* exportRows(list, { language, timeZone });
    });

    interface Shown {
      readonly collection: string;
      readonly fieldsVersion: string;
    }
    /** Runs a change only for an editor that showed every field the site has now. */
    const whenShown = Effect.fnUntraced(function* <A>(
      { collection, fieldsVersion: shown }: Shown,
      run: Effect.Effect<A, Error, InvocationServices>,
    ) {
      yield* editor.find(collection);
      return versions.get(collection) === shown ? yield* run : outdated;
    });
    type Operation = Parameters<typeof editor.mutate>[1];
    const change = Effect.fnUntraced(function* (shown: Shown, operation: Operation) {
      const { staff } = yield* Caller;
      return yield* whenShown(
        shown,
        editor.mutate(shown.collection, operation, staff?.id ?? siteActor),
      );
    });
    const decide = (action: "publish" | "withdraw" | "cancel") =>
      staffOperation({
        permission: "publish",
        input: Schema.Struct({ ...Shown, ...Decision.fields }),
        output: StaffChange,
        run: ({ collection, fieldsVersion: shown, ...input }) =>
          change({ collection, fieldsVersion: shown }, { action, input }),
      });

    return {
      prepare: (release) => prepareContent(database, options, tables, release),
      settle: () => settleContent(database, options, tables),
      site: {
        list: operation(Schema.Struct({ ...In, query: Query }), Page, ({ collection, query }) =>
          published.list(collection, query),
        ),
        get: operation(
          Schema.Struct({ ...In, id: Schema.NonEmptyString, query: Lookup }),
          Schema.NullOr(Entry),
          ({ collection, id, query }) => published.get(collection, id, query),
        ),
        preview: operation(
          Schema.Struct({ token: Schema.String, fallback: Schema.Boolean }),
          Schema.NullOr(Entry),
          ({ token, fallback }) =>
            isToken(token) ? previews.redeem(token, fallback) : Effect.succeed(null),
        ),
        drafts: operation(Schema.Struct({ ...In, ...DraftQuery.fields }), DraftPage, drafts),
        draft: operation(One, Schema.NullOr(Draft), ({ collection, id, locale }) =>
          editor.draft(collection, id, locale),
        ),
        save: operation(
          Schema.Struct({ ...In, ...SiteWrite.fields }),
          Change,
          ({ collection, ...input }) => editor.saveForSite(collection, input),
        ),
        delete: operation(
          Schema.Struct({ ...In, ...Decision.fields }),
          SiteDeletion,
          ({ collection, ...input }) => remove.unlessScheduled(collection, input),
        ),
      },
      studio: [
        group(
          "content",
          { label: { en: "Content", fr: "Contenu" }, icon: "library" },
          Object.entries(collections).map(([name, { label = readableName(name) }]) =>
            screen(`/content/${name}`, { label, permission: ["edit", "publish"] }),
          ),
        ),
      ],
      jobs: [handleJob(PublishScheduled, ({ payload }) => editor.runScheduled(payload))],
      staffHttp: {
        /** The list that Studio shows, as a CSV file. */
        export: staffRequest({ permission: ["edit", "publish"], run: exportDrafts }),
      },
      staff: {
        config: staffOperation({
          permission: ["edit", "publish"],
          input: Schema.Null,
          output: StaffConfig,
          run: () => Effect.succeed(config),
        }),
        list: staffOperation({
          permission: ["edit", "publish"],
          input: Schema.Struct({ ...In, ...DraftQuery.fields }),
          output: DraftPage,
          run: drafts,
        }),
        get: staffOperation({
          permission: ["edit", "publish"],
          input: One,
          output: Schema.NullOr(Draft),
          run: ({ collection, id, locale }) => editor.draft(collection, id, locale),
        }),
        history: staffOperation({
          permission: ["edit", "publish"],
          input: One,
          output: Schema.Array(Revision),
          run: Effect.fnUntraced(function* ({ collection, id, locale }) {
            const fields = yield* editor.find(collection, locale);
            return yield* listRevisions(database, collection, fields, id, locale);
          }),
        }),
        save: staffOperation({
          permission: "edit",
          input: Write.pipe(Schema.fieldsAssign(Shown)),
          output: StaffChange,
          run: ({ collection, fieldsVersion: shown, ...input }) =>
            change({ collection, fieldsVersion: shown }, { action: "save", input }),
        }),
        publish: decide("publish"),
        withdraw: decide("withdraw"),
        cancel: decide("cancel"),
        schedule: staffOperation({
          permission: "publish",
          input: Schema.Struct({ ...Shown, ...Schedule.fields }),
          output: StaffChange,
          run: ({ collection, fieldsVersion: shown, ...input }) =>
            change({ collection, fieldsVersion: shown }, { action: "schedule", input }),
        }),
        restore: staffOperation({
          permission: "edit",
          input: Schema.Struct({ ...Shown, ...Restore.fields }),
          output: StaffChange,
          run: ({ collection, fieldsVersion: shown, ...input }) =>
            change({ collection, fieldsVersion: shown }, { action: "restore", input }),
        }),
        delete: staffOperation({
          permission: "publish",
          input: Schema.Struct({ ...Shown, ...Decision.fields }),
          output: Schema.Union([...Deletion.members, Outdated]),
          run: ({ collection, fieldsVersion: shown, ...input }) =>
            whenShown({ collection, fieldsVersion: shown }, remove.always(collection, input)),
        }),
        preview: staffOperation({
          permission: ["edit", "publish"],
          input: Schema.Struct({ ...Shown, ...Decision.fields }),
          output: Issued,
          run: ({ collection, fieldsVersion: shown, ...input }) =>
            whenShown(
              { collection, fieldsVersion: shown },
              Effect.map(previews.issue(collection, input), (grant) =>
                grant
                  ? ({ status: "issued", ...grant } as const)
                  : ({ status: "conflict" } as const),
              ),
            ),
        }),
      },
    };
  }),
});
