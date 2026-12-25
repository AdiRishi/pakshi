import { AccountDeletion } from "@repo/accounts";
import { accountsLayer, accountsModule, signedInLayer } from "@repo/accounts/runtime";
import type { CollectionDefinition, SiteDefinition } from "@repo/definition";
import { Email } from "@repo/email";
import { filesLayer, filesModule } from "@repo/files/runtime";
import { Database, type Call, type RuleBroken } from "@repo/runtime";
import { openModules } from "@repo/testing/modules";
import { env } from "cloudflare:workers";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import type { SqlError } from "effect/sql/SqlError";
import type { Statement } from "effect/sql/Statement";

import { Access } from "../src/index.ts";
import { accessLayer, accessModule } from "../src/runtime/index.ts";

declare global {
  namespace Cloudflare {
    interface Env {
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

const readHeard = Schema.decodeUnknownSync(
  Schema.Struct({
    account: Schema.Struct({ email: Schema.String }),
    collection: Schema.String,
    entryId: Schema.String,
    reason: Schema.optionalKey(Schema.String),
  }),
);

type Changes<E> = Effect.Effect<readonly Statement<object>[], E, Call>;

/** Starts the module with real accounts. */
export async function openSite() {
  const deletion = Layer.effect(
    AccountDeletion,
    Effect.map(Access, ({ forget }) =>
      AccountDeletion.of({
        prepare: (id) => Effect.succeed(forget(id)),
        orRefuse: Effect.die,
      }),
    ),
  );
  const site = await openModules({
    definition,
    twice: true,
    modules: [filesModule, accountsModule, accessModule],
    layer: accountsLayer.pipe(
      Layer.provideMerge(deletion),
      Layer.provideMerge(accessLayer),
      Layer.provideMerge(signedInLayer),
      Layer.provideMerge(
        Layer.mergeAll(
          filesLayer({ bucket: env.FILES, images: env.IMAGES, secret: Redacted.make("secret") }),
          Layer.succeed(Email, { send: () => Effect.void, sendToStaff: () => Effect.void }),
        ),
      ),
    ),
  });
  const { ask } = site;
  return {
    ask,
    addAccount: async (email: string) => {
      const answer = await ask("accounts.add", { person: { email }, invite: false });
      const Added = Schema.Struct({ ok: Schema.Struct({ id: Schema.String }) });
      return Schema.decodeUnknownSync(Added)(answer).ok.id;
    },
    /** Saves changes of `Access` in one batch, as the payments module does. */
    change: <E>(...changes: ((access: Access["Service"]) => Changes<E>)[]) =>
      site.during(
        Effect.gen(function* (): Effect.gen.Return<
          void,
          E | RuleBroken | SqlError,
          Call | Access | Database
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
      await site.tick();
      return site.events
        .splice(0)
        .map(({ name, event }) => {
          const { account, collection, entryId, reason } = readHeard(event);
          const what = `${account.email} ${collection}/${entryId}`;
          return [name.replace("access.", ""), what, reason].join(" ").trim();
        })
        .toSorted();
    },
    rows: site.rows,
  };
}
