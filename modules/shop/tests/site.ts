import { accessServiceLayer, accessModule } from "@repo/access/runtime";
import { Accounts, CurrentAccount } from "@repo/accounts";
import { publish, saveDraft, unpublish } from "@repo/data";
import { dataLayer, dataModule } from "@repo/data/runtime";
import {
  productsCollection,
  shopCollections,
  type Fields,
  type SiteDefinition,
} from "@repo/definition";
import { type Json, type WireMoney } from "@repo/definition/wire";
import { Email, type NewEmail } from "@repo/email";
import { Files } from "@repo/files";
import { Call, Database, type SiteStorage } from "@repo/module/runtime";
import { Books, Providers } from "@repo/payments";
import type { PaymentsCalls } from "@repo/payments/contract";
import type { PaymentsStaffCalls } from "@repo/payments/contract/staff";
import {
  inDatabase,
  pretendBank,
  pretendMigrations,
  pretendProvider,
} from "@repo/payments/pretend";
import {
  aboutWith,
  afterDeletingLayer,
  type FindProvider,
  paymentRoutes,
  paymentsLayer,
  paymentsModule,
} from "@repo/payments/runtime";
import { openModules } from "@repo/testing/modules";
import { watched } from "@repo/testing/watched-storage";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Predicate from "effect/Predicate";
import type * as RpcGroup from "effect/rpc/RpcGroup";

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

export const minute = 60_000;
export const day = 24 * 60 * minute;
const address = "https://loom.example";
const find: FindProvider = (_site, title) => ({
  title,
  settings: {},
  wantsAddress: false,
  renewals: "automatic",
  refunds: true,
});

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
/** A shop with a real catalogue, pages and payment engine, a pretend bank, and a clock to move. */
export async function openShop({ missingKeys = [] }: { missingKeys?: readonly string[] } = {}) {
  const clock = { now: Date.parse("2027-03-10T09:00:00Z") };
  let rowsRead = 0;
  /** On Workers the clock moves with every answer from outside. */
  const storage = (real: SiteStorage) =>
    watched(real, {
      after: (done) => {
        clock.now += 1;
        rowsRead += done.rowsRead;
      },
    });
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
      readPart: () => Effect.undefined,
      use: () => [],
      forget: () => Effect.runSync(Effect.die(new Error("Nothing is deleted for good here."))),
      forgetUnnamed: () =>
        Effect.runSync(Effect.die(new Error("Nothing is deleted for good here."))),
      erase: () => Effect.succeed([]),
      usersOf: () => Effect.succeed([]),
      describe: () => Effect.succeed(new Map()),
    }),
    Layer.succeed(Email, {
      send: (email) => Effect.sync(() => void emails.push(email)),
      sendToStaff: () => Effect.die(new Error("The shop writes to buyers only.")),
    }),
  );
  const providers = Layer.effect(
    Providers,
    Effect.map(inDatabase, (store) =>
      Providers.of({
        about: aboutWith(find),
        missing: () => Effect.succeed(missingKeys),
        get: () => Effect.succeed(pretendProvider({ bank: pretendBank(store) })),
      }),
    ),
  );
  const site = await openModules({
    definition,
    address,
    clock,
    storage,
    modules: [
      { id: "pretend", migrations: pretendMigrations },
      dataModule,
      accessModule,
      paymentsModule(find),
      shopModule,
    ],
    layer: Layer.mergeAll(shopLayer, paymentsLayer).pipe(
      Layer.provideMerge(accessServiceLayer),
      Layer.provideMerge(dataLayer),
      Layer.provideMerge(Layer.mergeAll(afterDeletingLayer, orderGoods, providers, Books.layer)),
      Layer.provideMerge(followProducts),
      Layer.provideMerge(Layer.mergeAll(outside, people)),
    ),
    caller: {
      staff: {
        id: "mira",
        name: "Mira",
        email: "mira@loom.example",
        areas: ["content", "records", "money"],
        hasAuthenticator: false,
        passedSecondStep: false,
        language: "en",
      },
    },
  });
  const { run, during, settle, rows } = site;

  /** Pakshi asks the bank every hour what it doesn't know of yet. */
  const compareWithBank = async () => {
    await site.runJob("payments.compare", {});
    await settle();
  };

  const pages = HttpRouter.toWebHandler(
    Layer.mergeAll(checkoutRoutes, paymentRoutes).pipe(
      Layer.provideMerge(Layer.succeedContext(site.context)),
    ),
    { disableLogger: true },
  );
  const bank = await run(Effect.map(inDatabase, pretendBank));

  return {
    now: () => clock.now,
    /** How many rows the database read for something. */
    rowsReadBy: async <A>(work: () => Promise<A>) => {
      const before = rowsRead;
      await work();
      return rowsRead - before;
    },
    events: site.events,
    emails,
    during,
    settle,
    advance: (time: number) => site.advanceTo(clock.now + time),
    staff: site.asking<RpcGroup.Rpcs<typeof ShopStaffCalls | typeof PaymentsStaffCalls>>(),
    call: site.asking<RpcGroup.Rpcs<typeof ShopCalls | typeof PaymentsCalls>>(),
    fetchPage: site.serve(pages.handler),
    pay: (checkout: string, how?: { days?: number; bounces?: boolean }) =>
      run(bank.pay(checkout, how)),
    compareWithBank,
    /** How the bank treats the refunds that come next. */
    bankAnswersRefunds: (refunds: "done" | "refused") => run(bank.feel({ refunds })),
    refunds: () => run(bank.refundsMade),
    /** A buyer asks their bank for the money of the only payment, and Pakshi hears of it. */
    takeBack: async (minor: number) => {
      const [payment] = await run(bank.paymentsMade);
      await run(bank.takeBack(payment?.reference ?? "", "dispute", minor, "GBP"));
      await compareWithBank();
    },
    signIn: (guest: string, id: string) =>
      during(
        Effect.gen(function* () {
          const { batch } = yield* Database;
          yield* batch(yield* accountHooks.move(guest, { id, email: `${id}@home.example` }));
        }),
      ),
    rows,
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
      const [row] = await rows(
        "SELECT revision FROM pakshi_entries WHERE collection = ? AND id = ?",
        entry.collection,
        id,
      );
      await settle();
      const published = row?.["revision"];
      return { id, revision: Predicate.isString(published) ? published : null };
    },
    /** Puts a release online whose products have other fields of the site's own. */
    changeFields: async (fields: Fields) => {
      const next = { ...shop, fields };
      const changed = { ...definition, shop: next, collections: shopCollections(next, "GBP") };
      await site.release(changed);
      await during(shopModule.whenLive?.(changed) ?? Effect.void);
      await settle();
    },
    unpublishProduct: async (id: string) => {
      await during(unpublish({ collection: productsCollection, id, languages: ["en-GB"] }));
      await settle();
    },
  };
}
export type Shop = Awaited<ReturnType<typeof openShop>>;
