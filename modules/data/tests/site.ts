import { Accounts, CurrentAccount } from "@repo/accounts";
import type {
  CollectionDefinition,
  FieldDefinition,
  Fields,
  SiteDefinition,
} from "@repo/definition";
import { Email } from "@repo/email";
import { Files } from "@repo/files";
import { Call, Database, Events, Jobs, Refusal, Site, Studio, type Visitor } from "@repo/runtime";
import {
  activateRelease,
  addRelease,
  deliver,
  dispatcherOf,
  findRelease,
  jobMigrations,
  migrate,
  releaseMigrations,
  siteModule,
  type JobMessage,
} from "@repo/runtime/host";
import { env } from "cloudflare:workers";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";

import {
  DataCalls,
  dataLayer,
  dataModule,
  Records,
  type Change,
  type DataInput,
  type Row,
} from "../src/index.ts";
import { Collections } from "../src/schema/collections.ts";
import { prepare } from "../src/schema/prepare.ts";

declare global {
  namespace Cloudflare {
    interface Env {
      DB: D1Database;
    }
  }
}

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
  format: 1,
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
        readBytes: (id) => Effect.promise(async () => saved.get(id)?.arrayBuffer()),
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
        // The tests of the files themselves are in their own module.
        erase: () => Effect.succeed([]),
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
                },
              ]),
            ),
          ),
      }),
    ),
  );
  return { layer, uses };
}

/** The session of a visitor is the ID of their account here, and only "nobody" has none. */
const accountsInMemory = Layer.effectContext(
  Effect.map(Database, ({ sql }) => {
    const id = Effect.map(Call, ({ visitor }) => visitor?.session ?? null);
    const signedOut = new Refusal({ code: "signed_out", message: "Nobody is signed in." });
    return Context.empty().pipe(
      Context.add(CurrentAccount, {
        id,
        require: Effect.filterOrFail(id, Predicate.isNotNull, () => signedOut),
        query: Effect.map(id, (known) => sql`SELECT ${known} AS account_id`),
      }),
      Context.add(Accounts, {
        describe: (ids) =>
          Effect.succeed(
            new Map(
              ids.map((one) => [
                one,
                { id: one, email: `${one}@home.example`, name: `Name of ${one}` },
              ]),
            ),
          ),
        findByEmail: () => Effect.succeed(null),
        exists: (one) => sql`SELECT 1 WHERE ${one} <> 'nobody'`,
      }),
    );
  }),
);

/** The tests of this module send no emails and have no site. `apps/runtime` tests both. */
const nobodyElse = Layer.mergeAll(
  Layer.succeed(Email, {
    send: () => Effect.die(new Error("This site sends no emails.")),
    sendToStaff: () => Effect.die(new Error("This site sends no emails.")),
  }),
  Studio.layer("https://studio.example"),
  Layer.succeed(Site, {
    address: "https://site.example",
    run: () => Effect.die(new Error("There is no site to run this.")),
  }),
);

type Services =
  | Database
  | Jobs
  | Events
  | Files
  | Accounts
  | CurrentAccount
  | Collections
  | Records
  | Email
  | Site
  | Studio;

export interface Asker {
  readonly visitor?: Visitor | null;
  readonly files?: readonly File[];
  readonly release?: number;
}
type CallName = "data.get" | "data.list" | "data.count" | "data.left" | "data.write";
export const signedInAs = (session: string): Asker => ({
  visitor: { session, guest: null, preview: null, address: null },
});

export async function openSite(first: SiteDefinition) {
  const queue: JobMessage[] = [];
  const files = filesInMemory();
  const kernel = Events.layer.pipe(
    Layer.provideMerge(
      Jobs.layer({
        sendBatch: async (messages) => void queue.push(...messages.map(({ body }) => body)),
      }),
    ),
    Layer.provideMerge(Layer.mergeAll(files.layer, accountsInMemory, nobodyElse)),
    Layer.provideMerge(Database.layer(env.DB)),
  );
  const context: Context.Context<Services> = await Effect.runPromise(
    Effect.scoped(Layer.build(dataLayer.pipe(Layer.provideMerge(kernel)))),
  );

  /** Runs something as a request does, and then what it left for later. It throws a refusal. */
  const during = async <A, E>(
    effect: Effect.Effect<A, E, Services | Call>,
    { visitor = null, files: uploads = [], release: number }: Asker = {},
  ) => {
    const later: Effect.Effect<void>[] = [];
    const asked = Effect.flatMap(findRelease(number ?? "live"), (release) =>
      Effect.provideService(effect, Call, {
        release,
        run: null,
        extension: null,
        files: uploads,
        visitor,
        staff: {
          id: "asha",
          name: "Asha",
          email: "asha@example.com",
          areas: ["content", "records"],
          language: "en",
        },
        rememberGuest: () => undefined,
        after: (work) => void later.push(work),
      }),
    );
    const result = await Effect.runPromise(Effect.provideContext(asked, context));
    for (const work of later) await Effect.runPromise(work);
    return result;
  };

  const { run } = dispatcherOf([DataCalls]);
  const jobs = dispatcherOf(dataModule.jobs ? [dataModule.jobs] : []);
  const call = <Name extends CallName>(name: Name, input: DataInput<Name>, asker?: Asker) =>
    during(run(name, input), asker);
  const reading = { mine: false, language: null, include: [], withPrivate: false };
  type Listing = Partial<DataInput<"data.list">>;

  await Effect.runPromise(
    migrate([
      { module: "releases", migrations: releaseMigrations },
      { module: "jobs", migrations: jobMigrations },
      { module: dataModule.id, migrations: dataModule.migrations },
    ]).pipe(Effect.provideContext(context)),
  );

  /** Stores a release that the database fits. The live one goes on. */
  const prepareRelease = (definition: SiteDefinition) =>
    Effect.runPromise(
      Effect.andThen(siteModule.prepare?.(definition) ?? Effect.void, prepare(definition)).pipe(
        Effect.andThen(addRelease(definition)),
        Effect.provideContext(context),
      ),
    );
  const activate = (number: number) =>
    Effect.runPromise(Effect.provideContext(activateRelease(number), context));
  const release = async (definition: SiteDefinition) => activate(await prepareRelease(definition));
  await release(first);

  const write = async (changes: DataInput<"data.write">["changes"], asker?: Asker) =>
    readRows(await call("data.write", { changes }, asker));
  const one = async (change: Change, asker?: Asker) => {
    const [saved] = await write([change], asker);
    if (!saved) throw new Error("The write returned nothing.");
    return saved;
  };

  return {
    queue,
    fileUses: files.uses,
    during,
    call,
    prepareRelease,
    activate,
    release,
    write,
    create: (collection: string, values: Row, asker?: Asker) =>
      one(creating(collection, values, asker?.visitor != null), asker),
    update: (collection: string, id: string, values: Row, condition: Row | null = null) =>
      one({ change: "update", collection, mine: false, id, values, if: condition }),
    delete: (collection: string, id: string, forever = false) =>
      write([{ change: "delete", collection, mine: false, id, if: null, forever }]),
    get: async (collection: string, by: Row | string, options: Listing = {}, asker?: Asker) =>
      readRow(
        await call(
          "data.get",
          {
            ...reading,
            collection,
            by: Predicate.isString(by) ? { id: by } : { key: by },
            mine: options.mine ?? false,
            language: options.language ?? null,
            include: options.include ?? [],
            withPrivate: options.withPrivate ?? false,
          },
          asker,
        ),
      ),
    list: async (collection: string, options: Listing = {}, asker?: Asker) =>
      readPage(
        await call(
          "data.list",
          { ...reading, collection, where: {}, orderBy: [], limit: 100, cursor: null, ...options },
          asker,
        ),
      ),
    left: (collection: string, place: Row, asker?: Asker) =>
      call("data.left", { collection, place }, asker),
    leftOf: (collection: string, rule: string, place: Row = {}) =>
      call("data.left", { collection, rule, place }),
    runJob: (name: string, payload: Row) => during(jobs.run(name, payload)),
    /** Brings the jobs that are due, as the queue would. */
    settle: async () => {
      await during(Effect.flatMap(Jobs, ({ sweep }) => sweep));
      for (const message of queue.splice(0))
        if (jobs.has(message.name))
          await during(deliver({ message, attempts: 1, dead: false }, jobs.run));
        else queue.push(message);
    },
    rows: async (statement: string) => (await env.DB.prepare(statement).all()).results,
  };
}

const Saved = Schema.StructWithRest(Schema.Struct({ id: Schema.String }), [
  Schema.Record(Schema.String, Schema.Json),
]);
const readRow = Schema.decodeUnknownSync(Schema.NullOr(Saved));
const readRows = Schema.decodeUnknownSync(Schema.Array(Schema.NullOr(Saved)));
const readPage = Schema.decodeUnknownSync(
  Schema.Struct({ items: Schema.Array(Saved), nextCursor: Schema.NullOr(Schema.String) }),
);

export const creating = (
  collection: string,
  values: Row,
  mine = false,
  id: string = crypto.randomUUID(),
): Change => ({ change: "create", collection, mine, id, values });
