import { accessLayer, accessModule } from "@repo/access/runtime";
import { Accounts, CurrentAccount } from "@repo/accounts";
import { dataLayer, dataModule, publish, saveDraft, unpublish } from "@repo/data";
import {
  productsCollection,
  shopCollections,
  type Json,
  type SiteDefinition,
  type WireMoney,
} from "@repo/definition";
import { Email, type NewEmail } from "@repo/email";
import { Files } from "@repo/files";
import type { PaymentsCalls } from "@repo/payments/contract";
import type { PaymentsStaffCalls } from "@repo/payments/contract/staff";
import {
  inDatabase,
  pretendBank,
  pretendMigrations,
  pretendProvider,
} from "@repo/payments/pretend";
import {
  afterDeletingLayer,
  Books,
  paymentRoutes,
  paymentsLayer,
  paymentsModule,
  Providers,
} from "@repo/payments/runtime";
import { Call, Database, Events, Jobs, Limits, Site, Studio, type Visitor } from "@repo/runtime";
import {
  activateRelease,
  addRelease,
  deliver,
  dispatcherOf,
  findRelease,
  jobMigrations,
  limitsModule,
  migrate,
  releaseMigrations,
  type JobMessage,
} from "@repo/runtime/host";
import { env } from "cloudflare:workers";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import type * as Rpc from "effect/rpc/Rpc";
import type * as RpcGroup from "effect/rpc/RpcGroup";
import * as Schema from "effect/Schema";

import type { ShopCalls } from "../src/contract/index.ts";
import type { ShopStaffCalls } from "../src/contract/staff.ts";
import {
  accountHooks,
  checkoutRoutes,
  followProducts,
  orderGoods,
  shopLayer,
  shopModule,
} from "../src/runtime.ts";
import { atTime } from "./clock.ts";
import { watched } from "./watched-database.ts";

declare global {
  namespace Cloudflare {
    interface Env {
      DB: D1Database;
    }
  }
}

export const minute = 60_000;
export const day = 24 * 60 * minute;
const address = "https://loom.example";
const about = (title: string) => ({ title, settings: {}, learnsAddress: true });

const shop: NonNullable<SiteDefinition["shop"]> = {
  path: "/$language/products/$slug",
  deliverTo: ["GB", "IE"],
  fields: { maker: { kind: "text", optional: true } },
};
const definition: SiteDefinition = {
  format: 1,
  name: "Moor & Loom",
  timeZone: "Europe/London",
  languages: ["en-GB", "fr"],
  email: { from: "hello@loom.example" },
  accounts: { join: "anyone", signInWith: ["email"], fields: {} },
  payments: {
    currencies: { GBP: "pretend" },
    tax: { name: "VAT", percent: 20, number: "GB123456789" },
  },
  shop,
  collections: shopCollections(shop, "GBP"),
  pages: {},
  secrets: [],
  handlers: {
    events: ["order.paid", "order.cancelled", "payment.paid", "payment.refunded"],
    jobs: [],
    actions: [],
    reports: [],
    workflows: [],
  },
};

export const pounds = (minor: number): WireMoney => ({ $money: [minor, "GBP"] });
const readHeard = Schema.decodeUnknownSync(
  Schema.Struct({ handler: Schema.String, input: Schema.Json }),
);

type SiteCall = RpcGroup.Rpcs<typeof ShopCalls | typeof PaymentsCalls>;
type StaffCall = RpcGroup.Rpcs<typeof ShopStaffCalls | typeof PaymentsStaffCalls>;
type InputOf<Calls extends Rpc.Any, Name extends Calls["_tag"]> = Rpc.Payload<
  Rpc.ExtractTag<Calls, Name>
>;

/** A shop with a real catalogue, pages and payment engine, a pretend bank, and a clock to move. */
export async function openShop({ missingKeys = [] }: { missingKeys?: readonly string[] } = {}) {
  let now = Date.parse("2027-03-10T09:00:00Z");
  let rowsRead = 0;
  /** On Workers the clock moves with every answer from outside. */
  const db = watched(env.DB, (rows) => {
    now += 1;
    rowsRead += rows;
  });
  const queue: JobMessage[] = [];
  const later: Effect.Effect<void>[] = [];
  const events: { readonly name: string; readonly event: Json }[] = [];
  const emails: NewEmail[] = [];

  const people = Layer.effectContext(
    Effect.map(Database, ({ sql }) => {
      const id = Effect.map(Call, ({ visitor }) => visitor?.session ?? null);
      const describe = (ids: readonly string[]) =>
        Effect.succeed(
          new Map(ids.map((one) => [one, { id: one, email: `${one}@home.example`, name: null }])),
        );
      return Context.make(CurrentAccount, {
        id,
        require: Effect.die(new Error("Nothing in a shop needs an account.")),
        query: Effect.map(id, (one) => sql<object>`SELECT ${one}`),
      }).pipe(
        Context.add(Accounts, {
          describe,
          findByEmail: () => Effect.succeed(null),
          exists: () => sql<object>`SELECT 1`,
        }),
      );
    }),
  );
  const outside = Layer.mergeAll(
    Layer.succeed(Files, {
      save: () => Effect.die(new Error("Nobody uploads here.")),
      readBytes: () => Effect.undefined,
      use: () => [],
      forget: () => Effect.runSync(Effect.die(new Error("Nothing is deleted for good here."))),
      erase: () => Effect.succeed([]),
      usersOf: () => Effect.succeed([]),
      describe: () => Effect.succeed(new Map()),
    }),
    Layer.succeed(Site, {
      address,
      run: () => Effect.die(new Error("A test reads what the site would hear.")),
    }),
    Layer.succeed(Email, {
      send: (email) => Effect.sync(() => void emails.push(email)),
      sendToStaff: () => Effect.die(new Error("The shop writes to buyers only.")),
    }),
    Studio.layer("https://studio.example"),
    Limits.layer(Redacted.make("key")),
  );
  const kernel = Events.layer.pipe(
    Layer.provideMerge(
      Jobs.layer({ sendBatch: async (all) => void queue.push(...all.map(({ body }) => body)) }),
    ),
    Layer.provideMerge(outside),
    Layer.provideMerge(people),
    Layer.provideMerge(Database.layer(db)),
  );
  const providers = Layer.effect(
    Providers,
    Effect.map(inDatabase, (store) =>
      Providers.of({
        about,
        missing: () => Effect.succeed(missingKeys),
        get: () => Effect.succeed(pretendProvider({ bank: pretendBank(store) })),
        connect: () => Effect.void,
        disconnect: Effect.succeed([]),
      }),
    ),
  );
  const app = Layer.mergeAll(shopLayer, paymentsLayer).pipe(
    Layer.provideMerge(accessLayer),
    Layer.provideMerge(dataLayer),
    Layer.provideMerge(Layer.mergeAll(afterDeletingLayer, orderGoods, providers, Books.layer)),
    Layer.provideMerge(followProducts),
    Layer.provideMerge(kernel),
  );
  type Services = Layer.Success<typeof app>;
  const context: Context.Context<Services> = await Effect.runPromise(
    Effect.scoped(Layer.build(app)),
  );
  const runtime = <A, E>(work: Effect.Effect<A, E, Services>) =>
    Effect.runPromise(atTime(() => now, Effect.provideContext(work, context)));

  const modules = [dataModule, accessModule, paymentsModule(about), shopModule];
  await runtime(
    migrate([
      { module: "releases", migrations: releaseMigrations },
      { module: "jobs", migrations: jobMigrations },
      { module: "limits", migrations: limitsModule.migrations },
      { module: "pretend", migrations: pretendMigrations },
      ...modules.map(({ id, migrations }) => ({ module: id, migrations })),
    ]),
  );
  await runtime(
    Effect.gen(function* () {
      yield* dataModule.prepare?.(definition) ?? Effect.void;
      yield* activateRelease(yield* addRelease(definition), []);
    }),
  );
  const release = await runtime(findRelease("live"));

  /** Runs something for one caller, and then what it left for later. */
  const during = async <A, E>(
    work: Effect.Effect<A, E, Services | Call>,
    visitor: Visitor | null = null,
  ) => {
    const call = Call.of({
      release,
      visitor,
      staff: {
        id: "mira",
        name: "Mira",
        email: "mira@loom.example",
        areas: ["content", "records", "money"],
        language: "en",
      },
      extension: null,
      files: [],
      run: null,
      rememberGuest: () => undefined,
      after: (next) => void later.push(next),
    });
    const result = await runtime(Effect.provideService(work, Call, call));
    for (const next of later.splice(0)) await runtime(next);
    return result;
  };

  const jobs = dispatcherOf(modules.flatMap((one) => one.jobs ?? []));
  const siteCalls = dispatcherOf(modules.flatMap((one) => one.calls ?? []));
  const staffCalls = dispatcherOf(modules.flatMap((one) => one.staff ?? []));

  /** Runs everything that is due, and what that adds. */
  const settle = async () => {
    await during(Effect.flatMap(Jobs, ({ sweep }) => sweep));
    for (let message = queue.shift(); message; message = queue.shift()) {
      if (message.name === "site.run") {
        const { handler, input } = readHeard(message.payload);
        events.push({ name: handler.replace("event:", ""), event: input });
      } else if (!(await during(deliver({ message, attempts: 1, dead: false }, jobs.run))))
        throw new Error(`The job ${message.name} failed.`);
    }
  };
  const advance = async (time: number) => {
    const end = now + time;
    for (;;) {
      await settle();
      const next = await env.DB.prepare("SELECT min(due_at) AS at FROM pakshi_jobs_saved").first<
        number | null
      >("at");
      if (next === null || next > end) break;
      now = Math.max(now, next);
    }
    now = end;
    await settle();
  };

  /** Pakshi asks the bank every hour what it doesn't know of yet. */
  const compareWithBank = async () => {
    await during(jobs.run("payments.compare", {}));
    await settle();
  };

  const pages = HttpRouter.toWebHandler(
    Layer.mergeAll(checkoutRoutes, paymentRoutes).pipe(
      Layer.provideMerge(Layer.succeedContext(context)),
    ),
    { disableLogger: true },
  );
  const bank = await runtime(Effect.map(inDatabase, pretendBank));

  const staff = <Name extends StaffCall["_tag"]>(name: Name, input: InputOf<StaffCall, Name>) =>
    during(
      Effect.map(
        staffCalls.run(name, input),
        // SAFETY: `run` checks every answer against the contract, and all of them are JSON.
        (answer) => answer as Rpc.Success<Rpc.ExtractTag<StaffCall, Name>>,
      ),
    );

  return {
    now: () => now,
    /** How many rows D1 read for something. */
    rowsReadBy: async <A>(work: () => Promise<A>) => {
      const before = rowsRead;
      await work();
      return rowsRead - before;
    },
    events,
    emails,
    during,
    settle,
    advance,
    staff,
    call: <Name extends SiteCall["_tag"]>(
      name: Name,
      input: InputOf<SiteCall, Name>,
      visitor: Visitor | null,
    ) =>
      during(
        Effect.map(
          siteCalls.run(name, input),
          // SAFETY: `run` checks every answer against the contract, and all of them are JSON.
          (answer) => answer as Rpc.Success<Rpc.ExtractTag<SiteCall, Name>>,
        ),
        visitor,
      ),
    fetchPage: (request: Request, visitor: Visitor) =>
      during(
        Effect.gen(function* () {
          const call = yield* Call;
          const clock = yield* Clock.Clock;
          return yield* Effect.promise(() =>
            pages.handler(request, Context.make(Call, call).pipe(Context.add(Clock.Clock, clock))),
          );
        }),
        visitor,
      ),
    pay: (checkout: string, how?: { days?: number; bounces?: boolean }) =>
      runtime(bank.pay(checkout, how)),
    compareWithBank,
    /** How the bank treats the refunds that come next. */
    bankAnswersRefunds: (refunds: "done" | "refused") => runtime(bank.feel({ refunds })),
    refunds: () => runtime(bank.refundsMade),
    /** A buyer asks their bank for the money of the only payment, and Pakshi hears of it. */
    takeBack: async (minor: number) => {
      const [payment] = await runtime(bank.paymentsMade);
      await runtime(bank.takeBack(payment?.reference ?? "", "dispute", minor, "GBP"));
      await compareWithBank();
    },
    signIn: (guest: string, id: string) =>
      during(
        Effect.gen(function* () {
          const { batch } = yield* Database;
          yield* batch(yield* accountHooks.move(guest, { id, email: `${id}@home.example` }));
        }),
      ),
    rows: async (statement: string) => (await env.DB.prepare(statement).all()).results,
    /** Publishes a product as staff do, or changes one. A variant without an ID is new. */
    async publishProduct(
      { id = crypto.randomUUID(), revision = null }: { id?: string; revision?: string | null },
      values: { readonly [field: string]: Json },
      languages: readonly string[] = ["en-GB"],
    ) {
      const entry = { collection: productsCollection, id };
      const [language = "en-GB"] = languages;
      const saved = await during(saveDraft({ ...entry, language, values, revision }));
      await during(publish({ ...entry, languages, revision: saved.revision }));
      const [row] = await env.DB.prepare(
        "SELECT revision FROM pakshi_entries WHERE collection = ? AND id = ?",
      )
        .bind(entry.collection, id)
        .all<{ revision: string }>()
        .then(({ results }) => results);
      await settle();
      return { id, revision: row?.revision ?? null };
    },
    unpublishProduct: async (id: string) => {
      await during(unpublish({ collection: productsCollection, id, languages: ["en-GB"] }));
      await settle();
    },
  };
}
export type Shop = Awaited<ReturnType<typeof openShop>>;
