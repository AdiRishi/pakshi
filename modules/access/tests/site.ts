import { Accounts } from "@repo/accounts";
import { accountsModule, Auth, signedInLayer } from "@repo/accounts/runtime";
import { type CollectionDefinition, type SiteDefinition, siteFormat } from "@repo/definition";
import { pretendEmail } from "@repo/email/pretend";
import { filesLayer, filesModule } from "@repo/files/runtime";
import {
  Bucket,
  type Call,
  CodesADay,
  Database,
  type RuleBroken,
  Settings,
} from "@repo/module/runtime";
import { openModules } from "@repo/testing/modules";
import { env } from "cloudflare:workers";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import type { SqlError } from "effect/sql/SqlError";
import type { Statement } from "effect/sql/Statement";

import { Access } from "../src/index.ts";
import { accessServiceLayer, accessModule } from "../src/runtime.ts";

declare global {
  namespace Cloudflare {
    interface Env {
      FILES: R2Bucket;
    }
  }
}

const content: CollectionDefinition = { made: "content", fields: {} };
const pointsAt = (to: string) =>
  ({ kind: "reference", to, visitor: "read", optional: true }) as const;
export const definition = {
  format: siteFormat,
  name: "A school",
  timeZone: "Asia/Kolkata",
  languages: ["en"],
  collections: {
    courses: content,
    books: content,
    home: { made: "single", fields: {} },
    families: { made: "records", fields: {} },
  },
  pages: {},
  email: { from: "hello@school.example" },
  accounts: {
    join: "anyone",
    signInWith: ["email"],
    // More than the five parts that Cloudflare's SQLite allows in a UNION.
    fields: {
      familyId: pointsAt("families"),
      payerId: pointsAt("families"),
      helpsIds: { ...pointsAt("families"), many: true },
      firstId: pointsAt("courses"),
      secondId: pointsAt("courses"),
      thirdId: pointsAt("books"),
    },
  },
  secrets: [],
  handlers: {
    events: ["access.started", "access.ended"].map((event) => ({ event, name: "Hear it" })),
    jobs: [],
    actions: [],
    reports: [],
    workflows: [],
  },
} satisfies SiteDefinition;

const readHeard = Schema.decodeUnknownSync(
  Schema.Struct({
    account: Schema.Struct({ email: Schema.String }),
    collection: Schema.String,
    entryId: Schema.String,
    reason: Schema.optionalKey(Schema.String),
  }),
);

const secret = Redacted.make("secret");

type Changes<E> = Effect.Effect<readonly Statement<object>[], E, Call>;

/** Starts the module with real accounts. */
export async function openSite() {
  const site = await openModules({
    definition,
    twice: true,
    modules: [filesModule, accountsModule, accessModule],
    layer: (storage) =>
      accessServiceLayer.pipe(
        Layer.provideMerge(Layer.merge(signedInLayer, Auth.layer({ storage, secret }))),
        Layer.provideMerge(
          Layer.mergeAll(
            filesLayer({ bucket: env.FILES, secret }),
            pretendEmail(() => undefined),
            Settings.layer({}),
            Layer.succeed(Bucket, env.FILES),
            Layer.succeed(CodesADay, { most: null }),
          ),
        ),
      ),
  });
  const { ask } = site;
  return {
    ask,
    release: site.release,
    activate: site.activate,
    importPerson: (email: string, familyId: string) =>
      site.during(Accounts.use(({ bringIn }) => bringIn({ email, familyId }))),
    addAccount: async (email: string, fields: { familyId?: string } = {}) => {
      const answer = await ask("accounts.add", { person: { email, ...fields }, invite: null });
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
      await site.settle();
      return site.events
        .splice(0)
        .map(({ name, event }) => {
          const { account, collection, entryId, reason } = readHeard(event);
          const what = `${account.email} ${collection}/${entryId}`;
          return [name.replace("access.", ""), what, reason].join(" ").trim();
        })
        .toSorted();
    },
  };
}
