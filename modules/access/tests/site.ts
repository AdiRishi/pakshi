import { Accounts } from "@repo/accounts";
import type { accounts } from "@repo/accounts/contract";
import { accountsModule, Auth, signedInLayer } from "@repo/accounts/runtime";
import { type CollectionDefinition, type SiteDefinition, siteFormat } from "@repo/definition";
import { pretendEmail } from "@repo/email/pretend";
import { filesLayer, filesModule } from "@repo/files/runtime";
import type { OperationsOf } from "@repo/module/contract";
import { Bucket, CodesADay, Database, Settings } from "@repo/module/runtime";
import { openModules } from "@repo/testing/modules";
import { env } from "cloudflare:workers";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

import type { access } from "../src/contract/index.ts";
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
      favouriteCourseId: pointsAt("courses"),
      currentCourseId: pointsAt("courses"),
      bookId: pointsAt("books"),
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

type Change = (access: Access["Service"]) => ReturnType<Access["Service"]["give"]>;

const start = Date.parse("2027-01-01T09:00:00Z");
export const inDays = (days: number) => new Date(start + days * 86_400_000);

export async function openSite({ twice = false } = {}) {
  const clock = { now: start };
  const site = await openModules({
    definition,
    clock,
    twice,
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
  const ask = site.asking<OperationsOf<typeof access | typeof accounts>>();
  return {
    ask,
    setTime: (date: Date) => {
      clock.now = date.getTime();
    },
    release: site.release,
    activate: site.activate,
    importPerson: (email: string, familyId: string) =>
      site.during(Accounts.use(({ bringIn }) => bringIn({ email, familyId }))),
    addAccount: async (email: string, fields: { familyId?: string } = {}) => {
      const { id } = await ask("accounts.add", { person: { email, ...fields }, invite: null });
      return id;
    },
    change: (change: Change) =>
      site.during(
        Effect.gen(function* () {
          const statements = yield* Access.use(change);
          yield* (yield* Database).batch(statements);
        }),
      ),
    has: (accountId: string, collection: string, id: string) =>
      ask("access.has", { accountId, collection, id }),
    /** Deliver due jobs and return only the events since the last call. */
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
