import { Accounts, CurrentAccount } from "@repo/accounts";
import {
  dataLayer,
  dataModule,
  deleteEntry,
  publish,
  saveDraft,
  unpublish,
  type Row,
} from "@repo/data";
import type { FieldDefinition, Fields, Json, SiteDefinition } from "@repo/definition";
import { Email } from "@repo/email";
import { filesLayer, filesModule } from "@repo/files/runtime";
import { Call, Database, Events, Jobs, type Module, Refusal, Site, Studio } from "@repo/runtime";
import {
  activateRelease,
  addRelease,
  deliver,
  dispatcherOf,
  findRelease,
  jobMigrations,
  migrate,
  releaseMigrations,
  tick,
  type JobMessage,
} from "@repo/runtime/host";
import { env } from "cloudflare:workers";
import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

import { SearchCalls } from "../src/contract/index.ts";
import {
  followChanges,
  SearchIndex,
  searchLayer,
  searchModule,
  type Meaning,
} from "../src/runtime/index.ts";

declare global {
  namespace Cloudflare {
    interface Env {
      DB: D1Database;
      SEARCH: D1Database;
      FILES: R2Bucket;
      IMAGES: ImagesBinding;
    }
  }
}

export const text: FieldDefinition = { kind: "text" };

export const siteOf = (
  collections: { readonly [name: string]: Fields },
  options: Partial<SiteDefinition> = {},
): SiteDefinition => ({
  format: 1,
  name: "An archive",
  timeZone: "Asia/Kolkata",
  languages: ["en"],
  collections: Object.fromEntries(
    Object.entries(collections).map(([name, fields]) => [name, { made: "content", fields }]),
  ),
  pages: {},
  secrets: [],
  handlers: { events: [], jobs: [], actions: [], reports: [], workflows: [] },
  ...options,
});

const Found = Schema.Struct({
  ok: Schema.Array(
    Schema.Struct({
      collection: Schema.String,
      language: Schema.String,
      entry: Schema.Record(Schema.String, Schema.Json),
      passage: Schema.Struct({
        text: Schema.NullOr(Schema.String),
        field: Schema.String,
        at: Schema.NullOr(Schema.Finite),
      }),
    }),
  ),
});
const readFound = Schema.decodeUnknownSync(Found);

interface Asked {
  readonly in?: readonly string[];
  readonly limit?: number;
  readonly languages?: readonly string[];
}

/** Nobody signs in on this site, and it sends no emails and has no handlers. */
const nobody = Layer.mergeAll(
  Layer.effect(
    CurrentAccount,
    Effect.map(Database, ({ sql }) => ({
      id: Effect.succeed(null),
      require: Effect.fail(new Refusal({ code: "signed_out", message: "Nobody is signed in." })),
      query: Effect.succeed(sql<object>`SELECT NULL AS account_id`),
    })),
  ),
  Layer.effect(
    Accounts,
    Effect.map(Database, ({ sql }) => ({
      describe: () => Effect.succeed(new Map()),
      findByEmail: () => Effect.succeed(null),
      exists: () => sql<object>`SELECT 1`,
    })),
  ),
  Layer.succeed(Email, {
    send: () => Effect.die(new Error("This site sends no emails.")),
    sendToStaff: () => Effect.die(new Error("This site sends no emails.")),
  }),
  Studio.layer("https://studio.example"),
  Layer.succeed(Site, {
    address: "https://archive.example",
    run: () => Effect.die(new Error("This site has no handlers.")),
  }),
);

/** A site with the real data and files modules, and a queue that a test empties. */
export async function openSite(first: SiteDefinition, meaning: Meaning) {
  const queue: JobMessage[] = [];
  const app = searchLayer.pipe(
    Layer.provideMerge(dataLayer),
    Layer.provideMerge(Layer.mergeAll(followChanges, nobody)),
    Layer.provideMerge(SearchIndex.layer(env.SEARCH, meaning)),
    Layer.provideMerge(
      filesLayer({ bucket: env.FILES, images: env.IMAGES, secret: Redacted.make("secret") }),
    ),
    Layer.provideMerge(Events.layer),
    Layer.provideMerge(
      Jobs.layer({
        sendBatch: async (messages) => {
          queue.push(...messages.map(({ body }) => body));
        },
      }),
    ),
    Layer.provideMerge(Database.layer(env.DB)),
  );
  type Services = Layer.Success<typeof app>;
  const context: Context.Context<Services> = await Effect.runPromise(
    Effect.scoped(Layer.build(app)),
  );
  const during = async <A, E>(
    effect: Effect.Effect<A, E, Call | Services>,
    files: readonly File[] = [],
  ) => {
    const later: Effect.Effect<void>[] = [];
    const asked = Effect.flatMap(findRelease("live"), (release) =>
      Effect.provideService(effect, Call, {
        release,
        extension: null,
        files,
        visitor: null,
        staff: null,
        run: null,
        rememberGuest: () => undefined,
        after: (work) => void later.push(work),
      }),
    );
    const result = await Effect.runPromise(Effect.provideContext(asked, context));
    for (const work of later) await Effect.runPromise(work);
    return result;
  };

  const own: readonly Module<Services>[] = [filesModule, dataModule, searchModule];
  const jobs = dispatcherOf(own.flatMap((module) => module.jobs ?? []));
  const { answer } = dispatcherOf([SearchCalls]);
  await Effect.runPromise(
    migrate([
      { module: "releases", migrations: releaseMigrations },
      { module: "jobs", migrations: jobMigrations },
      ...own.map(({ id, migrations }) => ({ module: id, migrations })),
    ]).pipe(Effect.provideContext(context)),
  );

  const release = async (site: SiteDefinition) => {
    const prepare = Effect.forEach(own, (module) => module.prepare?.(site) ?? Effect.void);
    const number = await Effect.runPromise(
      prepare.pipe(Effect.andThen(addRelease(site)), Effect.provideContext(context)),
    );
    await Effect.runPromise(Effect.provideContext(activateRelease(number), context));
    await during(searchModule.whenLive?.(site) ?? Effect.void);
  };
  await release(first);

  const ask = async (call: string, input: { readonly [name: string]: Json }, asked: Asked) => {
    const { in: collections = null, limit = 10 } = asked;
    const all = { ...input, in: collections, limit };
    return readFound(await during(answer(call, all))).ok;
  };

  /** Runs the next job. It arrives twice, because it can. */
  const work = async () => {
    const message = queue.shift();
    if (!message) return false;
    const delivery = deliver({ message, attempts: 1, dead: false }, jobs.run);
    await Promise.all([during(delivery), during(delivery)]);
    return true;
  };

  let entries = 0;
  return {
    release,
    /** Writes an entry and publishes it. A `File` stands for an upload. */
    async publish(
      collection: string,
      values: { readonly [field: string]: Json | File },
      { id = `entry-${(entries += 1)}`, language = "en" } = {},
    ) {
      const files = Object.values(values).filter((value) => value instanceof File);
      const row: Row = Object.fromEntries(
        Object.entries(values).map(([name, value]) => [
          name,
          value instanceof File ? { $file: files.indexOf(value) } : value,
        ]),
      );
      const name = { collection, id };
      const revision = await during(currentRevision(id));
      const saved = await during(saveDraft({ ...name, language, values: row, revision }), files);
      await during(publish({ ...name, languages: [language], revision: saved.revision }));
      return id;
    },
    unpublish: (collection: string, id: string) =>
      during(unpublish({ collection, id, languages: ["en"] })),
    delete: (collection: string, id: string) =>
      during(
        Effect.flatMap(currentRevision(id), (revision) =>
          deleteEntry({ collection, id, revision: revision ?? "" }),
        ),
      ),
    /** Lets the clock and the queue do what is waiting. */
    async settle() {
      await during(tick([]));
      while (await work());
    },
    work,
    /** What the clock starts every hour. */
    async checkHourly() {
      const { definition } = await Effect.runPromise(
        Effect.provideContext(findRelease("live"), context),
      );
      for (const { job, payload } of searchModule.schedules?.(definition) ?? [])
        await during(jobs.run(job, { ...payload }));
    },
    find: (words: string, asked: Asked = {}) =>
      ask("search.find", { words, languages: asked.languages ?? null }, asked),
    like: (collection: string, id: string, asked: Asked = {}) =>
      ask("search.like", { entry: { [collection]: id }, language: null }, asked),
  };
}

const currentRevision = Effect.fnUntraced(function* (id: string) {
  const { sql } = yield* Database;
  const [entry] = yield* sql<{
    revision: string;
  }>`SELECT revision FROM pakshi_entries WHERE id = ${id}`;
  return entry?.revision ?? null;
});
