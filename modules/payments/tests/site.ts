import type { access } from "@repo/access/contract";
import { accessServiceLayer, accessModule } from "@repo/access/runtime";
import { Accounts, CurrentAccount } from "@repo/accounts";
import { accounts } from "@repo/accounts/contract";
import { Collections } from "@repo/data";
import type { DataCall } from "@repo/data/contract";
import { dataModule } from "@repo/data/runtime";
import { type CollectionDefinition, type SiteDefinition, siteFormat } from "@repo/definition";
import type { WireMoney } from "@repo/definition/wire";
import { pretendEmail, type Written } from "@repo/email/pretend";
import { noFiles } from "@repo/files/pretend";
import { invoicesModule, pretendPrinter } from "@repo/invoices/runtime";
import { contract, type InputOf, type OperationsOf } from "@repo/module/contract";
import type { JobMessage } from "@repo/module/host";
import {
  Bucket,
  Call,
  Database,
  defineModule,
  type Module,
  Refusal,
  type Staff,
} from "@repo/module/runtime";
import { openModules } from "@repo/testing/modules";
import { inObject } from "@repo/testing/site-object";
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
import type { PaymentProvider } from "../src/provider/index.ts";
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
      "payment.refunded",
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
  readonly amount?: number;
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
  permissions: ["payments.read", "payments.record", "payments.refund"],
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
});

type BankChange = Partial<PaymentProvider>;
interface Options {
  readonly definition?: SiteDefinition;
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
export async function openSite({ definition: site = definition, bankIs, seller }: Options = {}) {
  const clock = { now: Date.parse("2027-03-10T09:00:00Z") };
  const life = new Life();
  let account = "first";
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
              { id: name, email: emailOf(name), name: null, phone: null, language: null },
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
      }).pipe(
        Context.add(Accounts, {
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
          Effect.sync(() => {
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
      accessModule,
      invoicesModule,
      module,
      ...(seller ? [seller] : []),
    ],
    layer: accessServiceLayer.pipe(
      Layer.provideMerge(Collections.layer),
      Layer.provideMerge(providers),
      Layer.provideMerge(Books.layer),
      Layer.provideMerge(
        Layer.mergeAll(noFiles, inbox, people, pretendPrinter, Layer.succeed(Bucket, env.FILES)),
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
    now: () => clock.now,
    events,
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
    /** The owner sets the keys of another merchant account. */
    useAccount: (name: string) => {
      account = name;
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
    fetchPage,
    /** Copies the site's database, and gives back what puts the copy in its place. */
    backUp: async () => {
      const takenAt = clock.now;
      const saved = await inObject(({ sql }) =>
        sql
          .exec<{ name: string }>(
            `SELECT name FROM sqlite_master WHERE type = 'table'
              AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '\\_cf%' ESCAPE '\\'
              AND name <> 'pretend_bank'`,
          )
          .toArray()
          .map(({ name }) => ({ name, rows: sql.exec(`SELECT * FROM "${name}"`).toArray() })),
      );
      return async () => {
        queue.length = 0;
        await inObject((storage) =>
          storage.transactionSync(() => {
            const { sql } = storage;
            for (const { name, rows } of saved) {
              sql.exec(`DELETE FROM "${name}"`);
              for (const row of rows) {
                const columns = Object.keys(row).map((column) => `"${column}"`);
                sql.exec(
                  `INSERT INTO "${name}" (${columns.join(", ")})
                    VALUES (${columns.map(() => "?").join(", ")})`,
                  ...Object.values(row),
                );
              }
            }
            sql.exec(
              "INSERT INTO pakshi_restores VALUES (?, ?, ?)",
              crypto.randomUUID(),
              takenAt,
              clock.now,
            );
          }),
        );
      };
    },
    rows,
  };
}
export type TestSite = Awaited<ReturnType<typeof openSite>>;
