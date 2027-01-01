import type { access } from "@repo/access/contract";
import { accessServiceLayer, accessModule } from "@repo/access/runtime";
import { Accounts, CurrentAccount } from "@repo/accounts";
import { accounts } from "@repo/accounts/contract";
import { Collections } from "@repo/data";
import type { DataCall } from "@repo/data/contract";
import { dataModule, importModule } from "@repo/data/runtime";
import { type CollectionDefinition, type SiteDefinition, siteFormat } from "@repo/definition";
import type { WireMoney } from "@repo/definition/wire";
import { pretendEmail, type Written } from "@repo/email/pretend";
import { noFiles } from "@repo/files/pretend";
import { invoicesModule, pretendPrinter } from "@repo/invoices/runtime";
import { attentionModule, tick } from "@repo/kernel";
import type { attention, jobs } from "@repo/kernel/contract";
import { contract, type InputOf, type OperationsOf } from "@repo/module/contract";
import type { JobMessage } from "@repo/module/host";
import {
  Bucket,
  Call,
  Database,
  defineModule,
  type Module,
  Refusal,
  Settings,
  type Staff,
} from "@repo/module/runtime";
import { isolatedBucket } from "@repo/testing/bucket";
import { openModules } from "@repo/testing/modules";
import { env } from "cloudflare:workers";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";

import type { payments } from "../src/contract/index.ts";
import type { money as staffMoney } from "../src/contract/staff.ts";
import { Books, type PaymentsServices, Providers } from "../src/index.ts";
import {
  type Mood,
  inDatabase,
  pretendBank,
  pretendMigrations,
  pretendProvider,
} from "../src/pretend/index.ts";
import { type PaymentProvider, ProviderUnclear } from "../src/provider/index.ts";
import {
  aboutWith,
  type FindProvider,
  noticeRoute,
  paymentRoutes,
  paymentsModule,
} from "../src/runtime.ts";
import { fragile, Life } from "./fragile-database.ts";

declare global {
  namespace Cloudflare {
    interface Env {
      FILES: R2Bucket;
    }
  }
}

export const minute = 60_000;
export const day = 24 * 60 * minute;
const address = "https://school.example";

const text = { kind: "text" } as const;
const records = (
  fields: CollectionDefinition["fields"],
  more: Partial<CollectionDefinition> = {},
): CollectionDefinition => ({ made: "records", fields, ...more });

export const definition: SiteDefinition = {
  format: siteFormat,
  name: "A school",
  timeZone: "Europe/London",
  languages: ["en-GB", "fr"],
  accounts: { join: "anyone", signInWith: ["email"], fields: {} },
  email: { from: "hello@school.example" },
  payments: { currencies: { GBP: "pretend", INR: "pretend", MUR: "by_link" } },
  collections: {
    courses: { made: "content", fields: { title: text } },
    videos: { made: "content", fields: { title: text } },
    workshops: { made: "content", fields: { title: text } },
    bookings: records({ day: { kind: "date" } }, { capacity: [{ max: 2, per: ["day"] }] }),
    stays: records({ name: text }),
    meals: records({
      stayId: { kind: "reference", to: "stays", whenDeleted: "delete" },
    }),
    guests: records({
      workshopId: { kind: "reference", to: "workshops", whenDeleted: "delete" },
    }),
    lockers: records({ number: { kind: "number" } }, { unique: [["number"]] }),
    horses: records({ name: text }, { owned: true, whenAccountDeleted: "delete" }),
    rides: records({
      horseId: { kind: "reference", to: "horses", optional: true },
      paper: { kind: "file", private: true, optional: true },
    }),
  },
  pages: {},
  secrets: [],
  handlers: {
    events: [
      "payment.paid",
      "refund.approved",
      "refund.succeeded",
      "subscription.renewed",
      "subscription.payment_failed",
      "subscription.cancelled",
      "subscription.ended",
      "access.started",
      "access.ended",
    ].map((event) => ({ event, name: "Hear it" })),
    jobs: [],
    actions: [],
    reports: [],
    workflows: [],
  },
};

type StartInput = InputOf<typeof payments, "start">;
export type Sale = Partial<Omit<StartInput, "amount">> & {
  readonly amount?: number | Exclude<StartInput["amount"], WireMoney>;
  readonly currency?: string;
  readonly email?: string;
};
export const money = (minorUnits: number, currency = "GBP"): WireMoney => ({
  $money: [minorUnits, currency],
});

export const mira: Staff = {
  id: "mira",
  name: "Mira",
  email: "mira@school.example",
  permissions: ["people.read", "payments.read", "payments.record", "payments.refund"],
  hasAuthenticator: false,
  passedSecondStep: false,
  language: "en",
};

/** Somebody's address and account, from their first name. */
const emailOf = (name: string) => `${name}@home.example`;

const find: FindProvider = (_site, title) => ({
  title,
  settings: {},
  wantsAddress: false,
  renewals: title === "by_link" ? "by_link" : "automatic",
  refunds: true,
  least: () => 30,
});

type BankChange = Partial<PaymentProvider>;
interface Options {
  readonly definition?: SiteDefinition;
  readonly names?: Readonly<Record<string, string>>;
  readonly providerSchedules?: boolean;
  /** Where the bank differs from the pretend one, such as a charge that takes days. */
  readonly bankIs?: BankChange | ((real: PaymentProvider) => BankChange);
  /** Another module that sells something. */
  readonly seller?: Module<PaymentsServices>;
}

const aMoment = Effect.promise(() => scheduler.wait(0));

/** An account has the name in its address here, also for somebody who never signed in. */
const knownPeople = defineModule(
  contract("accounts", {
    operations: { find_or_add: accounts.operations.find_or_add },
  }),
  {
    migrations: [],
    handlers: {
      find_or_add: ({ email }) => Effect.succeed({ id: email?.split("@")[0] ?? "nobody" }),
    },
  },
);

/** A site with real records, access and pages, a pretend bank, and a clock that the test moves. */
export async function openSite({
  definition: site = definition,
  names = {},
  providerSchedules = false,
  bankIs,
  seller,
}: Options = {}) {
  const clock = { now: Date.parse("2027-03-10T09:00:00Z") };
  const life = new Life();
  let account = "first";
  const retired = new Set<string>();
  const emails: Written[] = [];
  const sent = new Set<string>();

  const people = Layer.effectContext(
    Effect.map(Database, ({ sql }) => {
      const id = Effect.map(Call, ({ visitor }) => visitor?.session ?? null);
      const describe = (ids: readonly string[]) =>
        Effect.succeed(
          new Map(
            ids.map((name) => [
              name,
              {
                id: name,
                email: emailOf(name),
                name: names[name] ?? null,
                phone: null,
                // Only Chloé has chosen one.
                language: name === "chloe" ? "fr" : null,
              },
            ]),
          ),
        );
      const signedOut = new Refusal({ code: "signed_out", message: "Sign in." });
      return Context.make(CurrentAccount, {
        id,
        require: Effect.filterOrFail(
          id,
          (name) => name !== null,
          () => signedOut,
        ),
        query: Effect.map(id, (name) => sql<object>`SELECT ${name}`),
        chosenIn: () => Effect.succeed(null),
      }).pipe(
        Context.add(Accounts, {
          bringIn: ({ email }) =>
            typeof email === "string"
              ? Effect.succeed(email.split("@")[0] ?? email)
              : Effect.die(new Error("An imported owner needs an email address.")),
          countUninvited: Effect.succeed(0),
          describe,
          titles: () => Effect.succeed(new Map()),
          canSignIn: () => Effect.succeed(true),
          // Of all of them, only the member has signed in with their address.
          findByEmail: (email, { proven } = { proven: false }) =>
            Effect.succeed(
              proven && email !== "member@home.example" ? null : (email.split("@")[0] ?? null),
            ),
          exists: () => sql<object>`SELECT 1`,
          versionOf: () => Effect.succeed("1"),
        }),
      );
    }),
  );
  const inbox = pretendEmail((email) => {
    life.check();
    if (email.once !== undefined && sent.has(email.once)) return;
    if (email.once !== undefined) sent.add(email.once);
    emails.push(email);
  });
  const providers = Layer.effect(
    Providers,
    Effect.gen(function* () {
      const store = yield* inDatabase;
      const bank = pretendBank(store);
      const alive = Effect.sync(life.check);
      const lasts = Effect.tap(Effect.sync(life.step));
      const provider = (byLink: boolean) =>
        pretendProvider({
          byLink,
          ...(providerSchedules &&
            !byLink && { schedules: { timeZone: site.timeZone, allows: () => true } }),
          bank: {
            ...bank,
            // Every question begins with this, and a real bank never answers at once.
            mood: Effect.andThen(aMoment, Effect.andThen(alive, bank.mood)),
            openCheckout: (checkout) => lasts(bank.openCheckout(checkout)),
            closeCheckout: (id) => lasts(bank.closeCheckout(id)),
            makeCharge: (charge) => lasts(bank.makeCharge(charge)),
            refund: (refund) => lasts(bank.refund(refund)),
          },
        });
      return Providers.of({
        about: aboutWith(find),
        missing: () => Effect.succeed([]),
        get: (name) =>
          Effect.gen(function* () {
            if (retired.has(name))
              return yield* new ProviderUnclear({ message: "Keys removed", keyRefused: true });
            const real = provider(name === "by_link");
            const change = bankIs instanceof Function ? bankIs(real) : bankIs;
            return { ...real, ...change, account };
          }),
      });
    }),
  );
  const module = paymentsModule(find);
  /** Jobs that ended with something nobody expected. */
  const failures: string[] = [];
  /** These are tried again. */
  const unfinished: JobMessage[] = [];
  const opened = await openModules({
    definition: site,
    address,
    clock,
    storage: (real) => fragile(real, life),
    beforeSending: life.check,
    onFailedJob: (message) => {
      unfinished.push(message);
      if (!life.isOver) failures.push(message.name);
    },
    modules: [
      { id: "pretend", migrations: pretendMigrations },
      knownPeople,
      dataModule,
      importModule,
      accessModule,
      invoicesModule,
      module,
      ...(seller ? [seller] : []),
      attentionModule([module]),
    ],
    layer: accessServiceLayer.pipe(
      Layer.provideMerge(Collections.layer),
      Layer.provideMerge(providers),
      Layer.provideMerge(Books.layer),
      Layer.provideMerge(
        Layer.mergeAll(
          noFiles,
          inbox,
          people,
          pretendPrinter,
          Settings.layer({}),
          Layer.succeed(Bucket, isolatedBucket(env.FILES)),
        ),
      ),
    ),
    caller: { staff: mira },
  });
  const { context, queue, events, run, during, runJob, rows } = opened;
  const has = opened.asking<OperationsOf<typeof access>>();

  /** Runs everything that the queue has, and what that adds. */
  const settle = async () => {
    queue.push(...unfinished.splice(0));
    await opened.settle();
  };
  /** What the clock starts every hour. */
  const hourly = async () => {
    for (const { job } of module.schedules?.(site) ?? []) await runJob(job, {});
    await settle();
  };
  const advanceTo = async (time: number) => {
    queue.push(...unfinished.splice(0));
    await opened.advanceTo(time);
    await hourly();
  };

  const bank = await run(Effect.map(inDatabase, pretendBank));

  const pages = HttpRouter.toWebHandler(
    Layer.mergeAll(paymentRoutes, noticeRoute).pipe(
      Layer.provideMerge(Layer.succeedContext(context)),
    ),
    { disableLogger: true },
  );
  const fetchPage = opened.serve(pages.handler);

  return {
    [Symbol.asyncDispose]: opened[Symbol.asyncDispose],
    now: () => clock.now,
    events,
    queue,
    deliver: opened.deliver,
    emails,
    failures,
    release: opened.release,
    life,
    during,
    call: opened.asking<OperationsOf<typeof payments>>({ staff: null }),
    ask: opened.asking,
    /** Reads and writes records as the site does. */
    data: opened.asking<DataCall>(),
    has: (accountId: string, collection: string, id = "all") =>
      has("access.has", { collection, id, accountId }),
    /** Asks as Mira, unless it is somebody else. */
    staff: opened.asking<OperationsOf<typeof staffMoney>>(),
    /** What Studio's first page shows her, and her buttons for jobs that were given up. */
    home: opened.asking<OperationsOf<typeof attention | typeof jobs>>(),
    /** The owner sets the keys of another merchant account. */
    useAccount: (name: string) => {
      account = name;
    },
    retireProvider: (name: string) => {
      retired.add(name);
    },
    /** The owner puts the keys in again. */
    reconnectProvider: (name: string) => {
      retired.delete(name);
    },
    /** What a deployment does once the release is live. */
    goLive: () => during(module.whenLive?.(site) ?? Effect.void),
    /** Runs one job, as the queue does. It can bring the same one twice. */
    job: runJob,
    /** What people do at the bank, and what the bank does. */
    bank: {
      pay: (id: string, how?: { days?: number; bounces?: boolean }) => run(bank.pay(id, how)),
      feel: (mood: Partial<Mood>) => run(bank.feel(mood)),
      takeBack: (
        payment: string,
        why: "refund" | "dispute",
        minorUnits: number,
        currency = "GBP",
      ) => run(bank.takeBack(payment, why, minorUnits, currency)),
      returnRefund: (id: string) => run(bank.returnRefund(id)),
      decide: (id: string, decided: "won" | "lost") => run(bank.decide(id, decided)),
      payments: () => run(bank.paymentsMade),
      refunds: () => run(bank.refundsMade),
      checkouts: () => run(bank.checkoutsMade),
      charges: () => run(bank.chargesMade),
    },
    advanceTo,
    /** Time passes, and Pakshi doesn't run. */
    sleepUntil: (time: number) => {
      clock.now = time;
    },
    advance: (time: number) => advanceTo(clock.now + time),
    hourly,
    settleDown: settle,
    /** What the clock does by itself, which also forgets failures that are a month old. */
    tick: async () => {
      await during(tick(module.schedules?.(site) ?? []));
      await settle();
    },
    /** Nothing tries these again by itself. Only staff or a schedule can. */
    stopRetries: () => void unfinished.splice(0),
    fetchPage,
    /** Copies the site's database, and gives back what puts the copy in its place. */
    backUp: () => opened.backUp(["pretend_bank"]),
    rows,
  };
}
export type TestSite = Awaited<ReturnType<typeof openSite>>;
