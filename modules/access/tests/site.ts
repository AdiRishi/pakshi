import { AccountDeletion } from "@repo/accounts";
import { AccountsCalls, AccountsStaffCalls } from "@repo/accounts/contract";
import { accountsLayer, accountsModule, signedInLayer } from "@repo/accounts/runtime";
import type { CollectionDefinition, Json, SiteDefinition } from "@repo/definition";
import { Email } from "@repo/email";
import { filesLayer, filesModule } from "@repo/files/runtime";
import { Call, Database, Events, Jobs, Limits, Site, type RuleBroken } from "@repo/runtime";
import {
  deliver,
  dispatcherOf,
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
import type { SqlError } from "effect/sql/SqlError";
import type { Statement } from "effect/sql/Statement";

import { AccessCalls } from "../src/contract/index.ts";
import { Access } from "../src/index.ts";
import { accessLayer, accessModule } from "../src/runtime/index.ts";

declare global {
  namespace Cloudflare {
    interface Env {
      DB: D1Database;
      FILES: R2Bucket;
      IMAGES: ImagesBinding;
    }
  }
}

const content: CollectionDefinition = { made: "content", fields: {} };
const definition: SiteDefinition = {
  format: 1,
  name: "A school",
  timeZone: "Asia/Kolkata",
  languages: ["en"],
  collections: { courses: content, books: content, home: { made: "single", fields: {} } },
  pages: {},
  email: { from: "hello@school.example" },
  accounts: { join: "anyone", signInWith: ["email"], fields: {} },
  secrets: [],
  handlers: {
    events: ["access.started", "access.ended"],
    jobs: [],
    actions: [],
    reports: [],
    workflows: [],
  },
};

const Heard = Schema.Struct({
  handler: Schema.String,
  input: Schema.Struct({
    account: Schema.Struct({ email: Schema.String }),
    collection: Schema.String,
    entryId: Schema.String,
    reason: Schema.optionalKey(Schema.String),
  }),
});
const readHeard = Schema.decodeUnknownSync(Schema.Struct({ payload: Heard }));

type Changes<E> = Effect.Effect<readonly Statement<object>[], E, Call>;

/** Starts the module with a real database, real accounts, and a queue and clock that a test drives. */
export async function openSite() {
  const queue: JobMessage[] = [];
  const later: Effect.Effect<void>[] = [];
  const heard: string[] = [];
  const deletion = Layer.effect(
    AccountDeletion,
    Effect.map(Access, ({ forget }) =>
      AccountDeletion.of({ prepare: (id) => Effect.succeed(forget(id)) }),
    ),
  );
  const app = accountsLayer.pipe(
    Layer.provideMerge(deletion),
    Layer.provideMerge(accessLayer),
    Layer.provideMerge(signedInLayer),
    Layer.provideMerge(
      Layer.mergeAll(
        filesLayer({ bucket: env.FILES, images: env.IMAGES, secret: Redacted.make("secret") }),
        Layer.succeed(Email, { send: () => Effect.void, sendToStaff: () => Effect.void }),
        Site.layer({
          send: () => Promise.reject(new Error("No handler runs here.")),
          secret: "secret",
          address: "https://school.example",
        }),
      ),
    ),
    Layer.provideMerge(Limits.layer(Redacted.make("secret"))),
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
  const during = async <A, E>(effect: Effect.Effect<A, E, Call | Services>) => {
    const result = await Effect.runPromise(
      effect.pipe(
        Effect.provideService(Call, {
          release: { number: 1, definition },
          extension: null,
          files: [],
          visitor: null,
          staff: null,
          run: null,
          rememberGuest: () => undefined,
          after: (work) => void later.push(work),
        }),
        Effect.provide(context),
      ),
    );
    for (const work of later.splice(0)) await Effect.runPromise(work);
    return result;
  };

  const own = [filesModule, accountsModule, accessModule];
  await during(
    migrate([
      { module: "releases", migrations: releaseMigrations },
      { module: "jobs", migrations: jobMigrations },
      ...own.map(({ id, migrations }) => ({ module: id, migrations })),
    ]),
  );
  const calls = dispatcherOf([AccountsCalls, AccountsStaffCalls, AccessCalls]);
  const jobs = dispatcherOf(own.flatMap((module) => module.jobs ?? []));
  const schedules = own.flatMap((module) => module.schedules?.(definition) ?? []);

  /** Delivers everything twice, because a queue can. */
  const drain = async () => {
    for (let message = queue.shift(); message; message = queue.shift()) {
      if (message.name === "site.run") {
        const { handler, input } = readHeard(message).payload;
        const { account, collection, entryId, reason } = input;
        const what = `${account.email} ${collection}/${entryId}`;
        heard.push([handler.replace("event:access.", ""), what, reason].join(" ").trim());
        continue;
      }
      const delivery = { message, attempts: 1, dead: false };
      await Promise.all([during(deliver(delivery, jobs.run)), during(deliver(delivery, jobs.run))]);
    }
  };

  const ask = (call: string, input: Json) => during(calls.answer(call, input));
  return {
    ask,
    addAccount: async (email: string) => {
      const answer = await ask("accounts.add", { person: { email }, invite: false });
      const Added = Schema.Struct({ ok: Schema.Struct({ id: Schema.String }) });
      return Schema.decodeUnknownSync(Added)(answer).ok.id;
    },
    /** Saves changes of `Access` in one batch, as the payments module does. */
    change: <E>(...changes: ((access: Access["Service"]) => Changes<E>)[]) =>
      during(
        Effect.gen(function* (): Effect.gen.Return<
          void,
          E | RuleBroken | SqlError,
          Call | Services
        > {
          const access = yield* Access;
          const statements = yield* Effect.forEach(changes, (change) => change(access));
          yield* (yield* Database).batch(statements.flat());
        }),
      ),
    has: async (accountId: string, collection: string, id: string) => {
      const answer = await ask("access.has", { accountId, collection, id });
      return "ok" in answer && answer.ok;
    },
    /** Runs the clock's jobs at the time that it is, and says what the site has heard since. */
    settle: async () => {
      await drain();
      await during(tick(schedules));
      await drain();
      return heard.splice(0).toSorted();
    },
    rows: async (statement: string) => (await env.DB.prepare(statement).all()).results,
  };
}
