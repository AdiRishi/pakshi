import { accessModule } from "@repo/access/runtime";
import { Accounts, CurrentAccount } from "@repo/accounts";
import {
  type CollectionDefinition,
  type FieldDefinition,
  type Fields,
  permissionsIn,
  type SiteDefinition,
  siteFormat,
} from "@repo/definition";
import { formInputs } from "@repo/definition/wire";
import { pretendEmail } from "@repo/email/pretend";
import { Files } from "@repo/files";
import type { InputOf } from "@repo/module/contract";
import {
  ask,
  Call,
  Database,
  Refusal,
  type Module,
  type Modules,
  type SiteStorage,
  type Visitor,
} from "@repo/module/runtime";
import { openModules } from "@repo/testing/modules";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

import type { ImportCall } from "../src/contract/importing.ts";
import {
  type Change,
  type DataCall,
  type DataInput,
  records,
  type Row,
} from "../src/contract/index.ts";
import type { DataStaffCall } from "../src/contract/staff.ts";
import { Collections } from "../src/index.ts";
import { dataModule, formRoutes, importModule } from "../src/runtime.ts";

export const collection = (
  made: CollectionDefinition["made"],
  fields: Fields,
  options: Omit<CollectionDefinition, "made" | "fields"> = {},
): CollectionDefinition => ({ made, fields, ...options });
export const text: FieldDefinition = { kind: "text" };

export const siteOf = (
  collections: SiteDefinition["collections"],
  options: Partial<SiteDefinition> = {},
): SiteDefinition => ({
  format: siteFormat,
  name: "A site",
  timeZone: "Asia/Kolkata",
  languages: ["en"],
  accounts: { join: "anyone", signInWith: ["email"], fields: {} },
  collections,
  pages: {},
  secrets: [],
  handlers: { events: [], jobs: [], actions: [], reports: [], workflows: [] },
  ...options,
});

/** Keeps uploads in memory, and remembers who uses them. */
function filesInMemory() {
  const saved = new Map<string, File>();
  const uses = new Map<string, readonly string[]>();
  const collections = new Map<string, string>();
  const layer = Layer.effect(
    Files,
    Effect.map(Database, ({ sql }) =>
      Files.of({
        save: (file) =>
          Effect.sync(() => {
            const id = `file-${saved.size + 1}`;
            saved.set(id, file);
            return id;
          }),
        findSame: () => Effect.succeed([]),
        readBytes: (id) => Effect.promise(async () => saved.get(id)?.arrayBuffer()),
        readPart: (id, { offset, length }) =>
          Effect.sync(() =>
            saved
              .get(id)
              ?.slice(offset, offset + length)
              .stream(),
          ),
        use: (owner, ids) => {
          uses.set(owner.id, ids);
          collections.set(owner.id, owner.collection);
          return [sql<object>`SELECT 1`];
        },
        forget: (_, ids) => {
          for (const owner of uses.keys())
            if (ids.includes(owner.split("/")[0] ?? "")) uses.delete(owner);
          return sql<object>`SELECT 1`;
        },
        // `apps/runtime` and the files' own module test what becomes of the files themselves.
        forgetUnnamed: (_, owners) => sql<object>`SELECT count(*) FROM (${owners})`,
        erase: () => Effect.succeed([]),
        keep: () => sql<object>`SELECT 1`,
        usersOf: (ids) =>
          Effect.succeed(
            [...uses].flatMap(([id, used]) =>
              used
                .filter((file) => ids.includes(file))
                .map((file) => ({ file, owner: { collection: collections.get(id) ?? "", id } })),
            ),
          ),
        describe: (ids, { private: isPrivate }) =>
          Effect.succeed(
            new Map(
              ids.map((id) => [
                id,
                {
                  id,
                  url: `/files/${isPrivate ? "private/" : ""}${id}`,
                  name: saved.get(id)?.name ?? "",
                  type: saved.get(id)?.type ?? "",
                  bytes: 1,
                  width: 40,
                  height: 30,
                  focus: { x: 0.5, y: 0.5 },
                  alt: {},
                  isInLibrary: false,
                  addedAt: 0,
                  replacedAt: null,
                },
              ]),
            ),
          ),
        idsAt: () => Effect.succeed(new Map()),
      }),
    ),
  );
  return { layer, uses };
}

/** The session of a visitor is the ID of their account here, and only "nobody" has none. Ravi pays in rupees. */
const accountsInMemory = Layer.effectContext(
  Effect.map(Database, ({ sql }) => {
    const id = Effect.map(Call, ({ visitor }) => visitor?.session ?? null);
    const signedOut = new Refusal({ code: "signed_out", message: "Nobody is signed in." });
    return Context.empty().pipe(
      Context.add(CurrentAccount, {
        id,
        require: Effect.filterOrFail(id, Predicate.isNotNull, () => signedOut),
        query: Effect.map(id, (known) => sql`SELECT ${known} AS account_id`),
        chosenIn: () => Effect.map(id, (known) => (known === "ravi" ? "INR" : null)),
      }),
      Context.add(Accounts, {
        bringIn: () => Effect.die(new Error("Nobody imports people here.")),
        countUninvited: Effect.succeed(0),
        describe: (ids) =>
          Effect.succeed(
            new Map(
              ids.map((one) => [
                one,
                {
                  id: one,
                  email: `${one}@home.example`,
                  name: `Name of ${one}`,
                  phone: null,
                  language: null,
                },
              ]),
            ),
          ),
        titles: (ids) => Effect.succeed(new Map(ids.map((one) => [one, `Name of ${one}`]))),
        canSignIn: () => Effect.succeed(true),
        findByEmail: () => Effect.succeed(null),
        exists: (one) => sql`SELECT 1 WHERE ${one} <> 'nobody'`,
        versionOf: () => Effect.succeed("1"),
      }),
    );
  }),
);

/** The tests of this module send no emails. `apps/runtime` tests them. */
const noEmails = pretendEmail(() => {
  throw new Error("This site sends no emails.");
});

export interface Asker {
  readonly actor?: "visitor";
  readonly staff?: null;
  readonly visitor?: Visitor | null;
  readonly files?: readonly File[];
  readonly release?: number;
}
export const signedInAs = (session: string | null): Asker => ({
  actor: "visitor",
  staff: null,
  visitor: { session, guest: null, preview: null, address: null },
});

export async function openSite(
  first: SiteDefinition,
  storage?: (real: SiteStorage) => SiteStorage,
  /** Hears what the module tells others. */
  others: readonly Module<Database | Modules>[] = [],
  options: Pick<Parameters<typeof openModules>[0], "site" | "onFailedJob"> = {},
) {
  const files = filesInMemory();
  const site = await openModules({
    ...options,
    ...(storage && { storage }),
    definition: first,
    modules: [dataModule, accessModule, importModule, ...others],
    layer: Collections.layer.pipe(
      Layer.provideMerge(Layer.mergeAll(files.layer, accountsInMemory, noEmails)),
    ),
    caller: {
      staff: {
        id: "asha",
        name: "Asha",
        email: "asha@example.com",
        permissions: [...permissionsIn(first).keys()],
        hasAuthenticator: false,
        passedSecondStep: false,
        language: "en",
      },
    },
  });
  const { queue, during, prepare: prepareRelease, activate, release, runJob, settle, rows } = site;
  const call = site.asking<DataCall>();
  const reading = { language: null, include: [], withPrivate: false };
  type Listing = Partial<DataInput<"data.list">>;

  const write = async (changes: DataInput<"data.write">["changes"], asker?: Asker) =>
    readRows(await call("data.write", { changes }, asker));
  const one = async (change: Change, asker?: Asker) => {
    const [saved] = await write([change], asker);
    if (!saved) throw new Error("The write returned nothing.");
    return saved;
  };

  return {
    queue,
    events: site.events,
    submit: async (
      name: string,
      values: Record<string, string | File>,
      visitor = signedInAs(null),
    ) => {
      const web = HttpRouter.toWebHandler(
        formRoutes.pipe(Layer.provide(Layer.succeedContext(site.context))),
        { disableLogger: true },
      );
      try {
        const body = new FormData();
        body.set(formInputs.waited, "5000");
        for (const [field, value] of Object.entries(values)) body.set(field, value);
        return await site.serve(web.handler)(
          new Request(`https://site.example/pakshi/forms/${name}`, {
            method: "POST",
            headers: { Accept: "application/json" },
            body,
          }),
          visitor,
        );
      } finally {
        await web.dispose();
      }
    },
    fileUses: files.uses,
    during,
    call,
    staff: site.asking<DataStaffCall>(),
    importing: site.asking<ImportCall>(),
    prepareRelease,
    activate,
    release,
    write,
    create: (collection: string, values: Row, asker?: Asker) =>
      one(creating(collection, values), asker),
    update: (collection: string, id: string, values: Row, condition: Row | null = null) =>
      one({ change: "update", collection, id, values, if: condition }),
    delete: (collection: string, id: string, forever = false) =>
      write([{ change: "delete", collection, id, if: null, forever }]),
    get: async (collection: string, by: Row | string, options: Listing = {}, asker?: Asker) =>
      readRow(
        await call(
          "data.get",
          {
            ...reading,
            collection,
            by: Predicate.isString(by) ? { id: by } : { key: by },
            language: options.language ?? null,
            include: options.include ?? [],
            withPrivate: options.withPrivate ?? false,
            ...(options.fallback && { fallback: options.fallback }),
            ...(options.select && { select: options.select }),
            ...(options.latest && { latest: true }),
            ...(options.currency !== undefined && { currency: options.currency }),
          },
          asker,
        ),
      ),
    /** Of the collection `bookings`. */
    tally: async (options: Partial<DataInput<"data.tally">>, asker?: Asker) =>
      readTallies(
        await call(
          "data.tally",
          {
            collection: "bookings",
            language: null,
            where: {},
            by: [],
            sum: null,
            withPrivate: false,
            ...options,
          },
          asker,
        ),
      ),
    list: async (collection: string, options: Listing = {}, asker?: Asker) =>
      readPage(
        await call(
          "data.list",
          {
            ...reading,
            collection,
            where: {},
            orderBy: [],
            limit: 100,
            cursor: null,
            ...options,
          },
          asker,
        ),
      ),
    count: (collection: string, options: Listing = {}, asker?: Asker) =>
      call("data.count", { collection, language: null, where: options.where ?? {} }, asker),
    /** As a payment does it: files go up first, and then it holds the places. */
    hold: (made: InputOf<typeof records, "prepare">["records"], until: number, by: string) =>
      during(
        Effect.gen(function* () {
          const ready = yield* ask(records, "prepare", { records: made, areTheirs: true });
          yield* ask(records, "hold", { records: ready, until, by });
        }),
      ),
    left: (collection: string, place: Row, asker?: Asker) =>
      call("data.left", { collection, place }, asker),
    leftOf: (collection: string, rule: string, place: Row = {}) =>
      call("data.left", { collection, rule, place }),
    runJob,
    settle,
    rows,
  };
}

const Saved = Schema.StructWithRest(Schema.Struct({ id: Schema.String }), [
  Schema.Record(Schema.String, Schema.Json),
]);
const readRow = Schema.decodeUnknownSync(Schema.NullOr(Saved));
const readRows = Schema.decodeUnknownSync(Schema.Array(Schema.NullOr(Saved)));
const readTallies = Schema.decodeUnknownSync(
  Schema.Array(
    Schema.Struct({
      group: Schema.Record(Schema.String, Schema.Json),
      count: Schema.Int,
      sum: Schema.NullOr(Schema.Json),
    }),
  ),
);
const readPage = Schema.decodeUnknownSync(
  Schema.Struct({
    items: Schema.Array(Saved),
    nextCursor: Schema.NullOr(Schema.String),
    total: Schema.NullOr(Schema.Int),
  }),
);

export const creating = (
  collection: string,
  values: Row,
  id: string = crypto.randomUUID(),
): Change => ({ change: "create", collection, id, values });
