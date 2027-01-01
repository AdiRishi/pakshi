import type { R2Bucket } from "@cloudflare/workers-types";
import { accessServiceLayer, accessModule } from "@repo/access/runtime";
import { Accounts, CurrentAccount } from "@repo/accounts";
import { accounts } from "@repo/accounts/contract";
import { openDraft, publish, saveDraft, unpublish } from "@repo/data";
import { Collections } from "@repo/data";
import type { data } from "@repo/data/contract";
import type { DataStaffCall } from "@repo/data/contract/staff";
import { dataModule, previewRoutes } from "@repo/data/runtime";
import {
  productsCollection,
  shopCollections,
  type Fields,
  permissionsIn,
  type SiteDefinition,
  siteFormat,
} from "@repo/definition";
import { WireMoney } from "@repo/definition/schema";
import { inEnglish } from "@repo/definition/texts";
import type { Json } from "@repo/definition/wire";
import { pretendEmail, type Written } from "@repo/email/pretend";
import { noFiles } from "@repo/files/pretend";
import { invoices, type IssuerForm } from "@repo/invoices/contract";
import { invoicesModule, pretendPrinter } from "@repo/invoices/runtime";
import { webhooksModule } from "@repo/kernel";
import type { receivers } from "@repo/kernel/contract";
import { type CallsOf, contract, type OperationsOf } from "@repo/module/contract";
import {
  ask,
  Bucket,
  Call,
  Database,
  defineModule,
  type Module,
  Settings,
  type SiteStorage,
  type Staff,
  tell,
} from "@repo/module/runtime";
import { Books, Providers } from "@repo/payments";
import type { payments } from "@repo/payments/contract";
import type { money } from "@repo/payments/contract/staff";
import {
  inDatabase,
  type PretendBank,
  pretendBank,
  pretendMigrations,
  pretendProvider,
} from "@repo/payments/pretend";
import type { PaymentProvider } from "@repo/payments/provider";
import {
  aboutWith,
  type FindProvider,
  noticeRoute,
  paymentRoutes,
  paymentsModule,
} from "@repo/payments/runtime";
import { isolatedBucket } from "@repo/testing/bucket";
import { openModules } from "@repo/testing/modules";
import { watched } from "@repo/testing/watched-storage";
import { env } from "cloudflare:workers";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import type { catalogue } from "../src/contract/catalogue.ts";
import type { couriers } from "../src/contract/couriers.ts";
import type { pricing, ShopCalls } from "../src/contract/index.ts";
import type { orders } from "../src/contract/orders.ts";
import type { deliverySettings, salesReports, ShopStaffCalls } from "../src/contract/staff.ts";
import type { waysToPay } from "../src/contract/staff/ways.ts";
import type { stock } from "../src/contract/stock.ts";
import type { taxes } from "../src/contract/taxes.ts";
import {
  type Couriers,
  pretendCouriers,
  shopLayer,
  shopModule,
  shopPages,
} from "../src/runtime.ts";

declare global {
  namespace Cloudflare {
    interface Env {
      FILES: R2Bucket;
    }
  }
}

export const minute = 60_000;
export const day = 24 * 60 * minute;
const address = "https://loom.example";
const find: FindProvider = (_site, title) => ({
  title,
  settings: {},
  wantsAddress: false,
  renewals: "automatic",
  refunds: true,
  least: () => 30,
});

const shop = {
  path: "/$language/products/$slug",
  fields: { maker: { kind: "text", optional: true } },
} as const;
const siteWith = (
  deliverTo: readonly string[],
  fields: Fields = shop.fields,
  hear: readonly string[] = [],
): SiteDefinition => ({
  format: siteFormat,
  name: "Moor & Loom",
  timeZone: "Europe/London",
  languages: ["en-GB", "fr"],
  email: { from: "hello@loom.example" },
  accounts: { join: "anyone", signInWith: ["email"], fields: {} },
  payments: { currencies: { GBP: "pretend" } },
  shop: { ...shop, deliverTo, fields },
  collections: shopCollections({ ...shop, deliverTo, fields }),
  pages: {},
  secrets: [],
  handlers: {
    events: [
      "order.placed",
      "order.paid",
      "order.cancelled",
      "payment.paid",
      "refund.approved",
      "refund.succeeded",
      ...hear,
    ].map((event) => ({
      event,
      name: "Hear it",
    })),
    jobs: [],
    actions: [],
    reports: [],
    workflows: [],
  },
});

/** Every question begins with the mood of the bank, and a real one never answers at once. */
const slow = (bank: PretendBank, wait: () => Promise<void>): PretendBank => ({
  ...bank,
  mood: Effect.andThen(Effect.promise(wait), bank.mood),
});

/** A person has the name in their address here, also somebody who never signed in. */
const knownPeople = defineModule(
  contract("accounts", { operations: { find_or_add: accounts.operations.find_or_add } }),
  {
    migrations: [],
    handlers: {
      find_or_add: ({ email }) =>
        Effect.succeed({ id: email?.toLowerCase().split("@")[0] ?? "nobody" }),
    },
  },
);

/** Looks after the whole shop. */
export const mira: Staff = {
  id: "mira",
  name: "Mira",
  email: "mira@loom.example",
  permissions: [...permissionsIn(siteWith([])).keys()],
  hasAuthenticator: false,
  passedSecondStep: false,
  language: "en",
};

export const pounds = (minorUnits: number): typeof WireMoney.Type => ({
  $money: [minorUnits, "GBP"],
});
const readVariants = Schema.decodeUnknownOption(
  Schema.Array(
    Schema.StructWithRest(
      Schema.Struct({
        id: Schema.optionalKey(Schema.String),
        price: Schema.optionalKey(WireMoney),
      }),
      [Schema.Record(Schema.String, Schema.Json)],
    ),
  ),
);
/** Tests write the price beside the size. It is saved apart from the product. */
function readPriced(values: { readonly [field: string]: Json }) {
  const variants = Option.getOrUndefined(readVariants(values["variants"]))?.map((variant) => ({
    ...variant,
    id: variant.id ?? crypto.randomUUID(),
  }));
  if (!variants) return { ...values, prices: [] };
  return {
    ...values,
    variants: variants.map((variant) =>
      Object.fromEntries(Object.entries(variant).filter(([name]) => name !== "price")),
    ),
    prices: variants.flatMap(({ id, price }) => (price ? [{ variant: id, price }] : [])),
  };
}

/** In Britain, and registered for its VAT. */
const kendal: IssuerForm = {
  legalName: "Moor & Loom Ltd",
  legalForm: "",
  place: {
    line1: "12 Weaver Lane",
    line2: "",
    city: "Kendal",
    region: "",
    postcode: "LA9 4AB",
    country: "GB",
  },
  taxNumberName: "VAT",
  taxNumber: "GB123456789",
  otherNumbers: [],
  footer: "",
  timeZone: "Europe/London",
  yearStarts: 4,
  invoiceFormat: "INV-",
  creditFormat: "CN-",
  width: 4,
  keepsFor: 6,
  isMain: true,
  collects: [
    { place: "GB", ratesOf: { country: "GB", region: "" }, goodsUpTo: null, taxNumber: null },
  ],
};

/** A shop with a real catalogue, pages and payment engine, a pretend bank, and a clock to move. */
interface ShopOptions {
  readonly returns?: NonNullable<SiteDefinition["shop"]>["returns"];
  readonly hear?: readonly string[];
  readonly feed?: {
    readonly events: readonly string[];
    readonly send: (request: Request) => Promise<Response>;
  };
  readonly tax?: {
    readonly recording?: true;
    readonly settings: Record<string, string>;
    readonly send: (request: Request) => Promise<Response>;
  };
  readonly courier?: Layer.Layer<Couriers>;
  readonly missingKeys?: readonly string[];
  readonly currencies?: readonly string[];
  readonly deliverTo?: readonly string[];
  /** Whether staff have written down their business. */
  readonly seller?: boolean;
  /** What the site stores beside its products. */
  readonly collections?: SiteDefinition["collections"];
  /** Whatever else hears what the shop hears. */
  readonly also?: Module<never>;
}
export async function openShop({
  returns,
  hear = [],
  feed,
  courier,
  tax,
  missingKeys = [],
  currencies = ["GBP"],
  deliverTo = ["GB", "IE"],
  seller = true,
  collections,
  also,
}: ShopOptions = {}) {
  const plain: SiteDefinition = {
    ...siteWith(deliverTo, shop.fields, hear),
    payments: {
      currencies: Object.fromEntries(currencies.map((currency) => [currency, "pretend"])),
    },
    webhooks: { feed: { events: feed?.events ?? [] } },
  };
  const definition = {
    ...plain,
    shop: {
      ...shop,
      deliverTo,
      ...(returns && { returns }),
      ...(tax && {
        taxProviders: {
          postcode: {
            title: "Postcode",
            secrets: { POSTCODE_KEY: "Under Keys." },
            ...(tax.recording && { recording: tax.recording }),
          },
        },
      }),
      ...(courier && {
        couriers: {
          post: { title: "Post", secrets: {}, cancels: true, notices: true, follows: true },
        },
      }),
    },
    collections: { ...plain.collections, ...collections },
  };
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
  const emails: Written[] = [];

  const people = Layer.effectContext(
    Effect.map(Database, ({ sql }) => {
      const id = Effect.map(Call, ({ visitor }) => visitor?.session ?? null);
      const describe = (ids: readonly string[]) =>
        Effect.succeed(
          new Map(
            ids.map((one) => [
              one,
              { id: one, email: `${one}@home.example`, name: null, phone: null, language: null },
            ]),
          ),
        );
      return Context.make(CurrentAccount, {
        id,
        require: Effect.die(new Error("Nothing in a shop needs an account.")),
        query: Effect.map(id, (one) => sql<object>`SELECT ${one}`),
        chosenIn: () => Effect.succeed(null),
      }).pipe(
        Context.add(Accounts, {
          bringIn: () => Effect.die(new Error("Nobody imports people here.")),
          countUninvited: Effect.succeed(0),
          describe,
          titles: () => Effect.succeed(new Map()),
          canSignIn: () => Effect.succeed(true),
          findByEmail: () => Effect.succeed(null),
          exists: () => sql<object>`SELECT 1`,
          versionOf: () => Effect.succeed("1"),
        }),
      );
    }),
  );
  const outside = Layer.mergeAll(
    Settings.layer(tax?.settings ?? {}),
    courier ?? pretendCouriers,
    noFiles,
    pretendPrinter,
    Layer.succeed(Bucket, isolatedBucket(env.FILES)),
    pretendEmail((email) => void emails.push(email)),
  );
  let account: string | undefined;
  let refundAtBank: ((provider: PaymentProvider) => PaymentProvider["refund"]) | undefined;
  let nextRequest: (() => Promise<void>) | undefined;
  const waitForBank = async () => {
    const action = nextRequest;
    nextRequest = undefined;
    await scheduler.wait(0);
    await action?.();
  };
  const providers = Layer.effect(
    Providers,
    Effect.map(inDatabase, (store) =>
      Providers.of({
        about: aboutWith(find),
        missing: () => Effect.succeed(missingKeys),
        get: () => {
          const bank = pretendProvider({ bank: slow(pretendBank(store), waitForBank) });
          const provider = account ? { ...bank, account } : bank;
          return Effect.succeed(
            refundAtBank ? { ...provider, refund: refundAtBank(provider) } : provider,
          );
        },
      }),
    ),
  );
  const send = feed?.send ?? tax?.send;
  const site = await openModules({
    definition,
    ...(send && { site: { send } }),
    address,
    clock,
    storage,
    modules: [
      { id: "pretend", migrations: pretendMigrations },
      dataModule,
      accessModule,
      invoicesModule,
      knownPeople,
      paymentsModule(find),
      shopModule,
      // openModules already installs webhook storage.
      ...(feed ? [{ ...webhooksModule, migrations: [] }] : []),
      ...(also ? [also] : []),
    ],
    layer: shopLayer.pipe(
      Layer.provideMerge(accessServiceLayer),
      Layer.provideMerge(Collections.layer),
      Layer.provideMerge(Layer.mergeAll(providers, Books.layer)),
      Layer.provideMerge(Layer.mergeAll(outside, people)),
    ),
    caller: {
      staff: mira,
    },
  });
  const { run, during, settle, rows } = site;

  /** Pakshi asks the bank every hour what it doesn't know of yet. */
  const compareWithBank = async () => {
    await site.runJob("payments.compare", {});
    await settle();
  };

  const pages = HttpRouter.toWebHandler(
    Layer.mergeAll(shopPages, paymentRoutes, noticeRoute, previewRoutes).pipe(
      Layer.provideMerge(Layer.succeedContext(site.context)),
    ),
    { disableLogger: true },
  );
  const bank = await run(Effect.map(inDatabase, pretendBank));
  await during(shopModule.whenLive?.(definition) ?? Effect.void);
  /** Writes down who sells, and where they collect tax. */
  const saveSeller = (business: Partial<IssuerForm>, id: string | null = null) =>
    during(
      ask(invoices, "save_issuer", {
        id,
        issuer: { ...kendal, ...business },
        next: { invoice: null, credit_note: null },
      }),
    );
  if (seller) await saveSeller({});

  const staff = site.asking<
    | Extract<DataStaffCall, { readonly _tag: "content.preview" | "content.open" }>
    | CallsOf<typeof ShopStaffCalls>
    | OperationsOf<
        | typeof receivers
        | typeof money
        | typeof invoices
        | typeof orders
        | typeof waysToPay
        | typeof catalogue
        | typeof couriers
        | typeof deliverySettings
        | typeof salesReports
        | typeof pricing
        | typeof stock
        | typeof taxes
      >
  >();
  return {
    saveSeller,
    now: () => clock.now,
    /** How many rows the database read for something. */
    rowsReadBy: async <A>(work: () => Promise<A>) => {
      const before = rowsRead;
      const result = await work();
      return { result, rows: rowsRead - before };
    },
    /** What the site has heard of money and of what ended. */
    get events() {
      return site.events.filter(({ name }) => name !== "order.placed");
    },
    /** All that it has heard, also of orders before their money. */
    heard: site.events,
    emails,
    during,
    settle,
    runJob: site.runJob,
    /** Copies the site's database, and gives back what puts the copy in its place. The bank forgets nothing. */
    backUp: (options?: { runAfterwards?: boolean }) => site.backUp(["pretend_bank"], options),
    /** What Studio's first page says about the shop. */
    attention: async () => {
      const items = await during(shopModule.attention ?? Effect.succeed([]));
      return items.map(({ title, count }) => ({ title: inEnglish(title), count }));
    },
    /** What waits for staff there. */
    waits: async () => {
      const items = await during(shopModule.waits ?? Effect.succeed([]));
      return items.map(({ title, count }) => ({ title: inEnglish(title), count }));
    },
    /** Let jobs fall due without running them. */
    elapse: (time: number) => {
      clock.now += time;
    },
    advance: (time: number) => site.advanceTo(clock.now + time),
    staff,
    call: site.asking<CallsOf<typeof ShopCalls> | OperationsOf<typeof payments | typeof pricing>>(),
    data: site.asking<OperationsOf<typeof data>>(),
    fetchPage: site.serve(pages.handler),
    pay: (checkout: string, how?: { days?: number; bounces?: boolean }) =>
      run(bank.pay(checkout, how)),
    compareWithBank,
    /** How the bank treats the refunds that come next. */
    bankAnswersRefunds: (refunds: "done" | "refused") => run(bank.feel({ refunds })),
    /** Whether the bank answers what Pakshi asks. Buyers can pay there in any case. */
    bankAnswers: (answers: boolean) => run(bank.feel({ answers })),
    /** Whether the bank closes a page when Pakshi asks. Some can't, and take money on it for days. */
    bankCloses: (closes: boolean) => run(bank.feel({ closes })),
    duringNextBankRequest(action: () => Promise<void>) {
      nextRequest = action;
    },
    useAccount(name: string) {
      account = name;
    },
    setRefundResponse(response: (provider: PaymentProvider) => PaymentProvider["refund"]) {
      refundAtBank = response;
    },
    refunds: () => run(bank.refundsMade),
    decide: (id: string, outcome: "won" | "lost") => run(bank.decide(id, outcome)),
    paymentsAtBank: () => run(bank.paymentsMade),
    dashboardRefund: (reference: string, minorUnits: number) =>
      run(bank.takeBack(reference, "refund", minorUnits, "GBP")),
    /** A buyer goes to their bank. Pakshi hears of it when it asks. */
    dispute: (reference: string, minorUnits: number) =>
      run(bank.takeBack(reference, "dispute", minorUnits, "GBP")),
    /** A buyer asks their bank for the money of the only payment, and Pakshi hears of it. */
    takeBack: async (minorUnits: number) => {
      const [payment] = await run(bank.paymentsMade);
      await run(bank.takeBack(payment?.reference ?? "", "dispute", minorUnits, "GBP"));
      await compareWithBank();
    },
    signIn: (guest: string, id: string) =>
      during(tell(accounts, "moved", { guest, account: id, email: `${id}@home.example` })),
    /** What staff would have to see to set the address of an account. */
    opens: async (account: string, proven: string | null) =>
      (await during(tell(accounts, "opens", { account, proven }))).flat(),
    changeAddress: (account: string, before: string, now: string) =>
      during(tell(accounts, "readdressed", { account, before, now, proven: before })),
    /** Somebody deletes their account. */
    erase: (account: string, restoring = false) =>
      during(
        tell(accounts, "erased", { account, restoring, addresses: [`${account}@home.example`] }),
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
      const { prices, ...product } = readPriced(values);
      const known = await staff("shop.prices", { products: [id] });
      const changes = prices.map(({ variant, price }) => {
        const now = known.find((one) => one.variant === variant)?.price?.$money;
        return { product: id, variant, price: { from: now ? { $money: now } : null, to: price } };
      });
      if (changes.length) await staff("shop.set_prices", { changes });
      const saved = await during(saveDraft({ ...entry, language, values: product, revision }));
      await during(publish({ ...entry, languages, revision: saved.revision }));
      await settle();
      const published = await during(openDraft(entry, language));
      return { id, revision: published.revision };
    },
    removeTaxProviders: () =>
      site.release({ ...definition, shop: { ...definition.shop, taxProviders: {} } }),
    changeCurrencies: async (next: readonly string[]) => {
      const payments = {
        currencies: Object.fromEntries(next.map((currency) => [currency, "pretend"])),
      };
      await site.release({ ...definition, payments });
      await settle();
    },
    /** Puts a release online whose products have other fields of the site's own. */
    changeFields: async (fields: Fields) => {
      const changed = siteWith(deliverTo, fields, hear);
      await site.release(changed);
      await during(shopModule.whenLive?.(changed) ?? Effect.void);
      await settle();
    },
    unpublishProduct: async (id: string) => {
      const entry = { collection: productsCollection, id };
      const { revision } = await during(openDraft(entry, "en-GB"));
      await during(unpublish({ ...entry, revision, languages: ["en-GB"] }));
      await settle();
    },
  };
}
export type Shop = Awaited<ReturnType<typeof openShop>>;
