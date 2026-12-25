import { accessLayer, accessModule } from "@repo/access/runtime";
import { Accounts, CurrentAccount } from "@repo/accounts";
import { dataLayer, dataModule } from "@repo/data";
import type { CollectionDefinition, Json, SiteDefinition, WireMoney } from "@repo/definition";
import { Email, type NewEmail } from "@repo/email";
import { Files } from "@repo/files";
import {
  Call,
  Database,
  Events,
  Jobs,
  Limits,
  Refusal,
  Site,
  Studio,
  type TextLanguage,
  type Visitor,
} from "@repo/runtime";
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

import type { PaymentsInput } from "../src/contract/index.ts";
import { PaymentsCalls } from "../src/contract/index.ts";
import {
  type Mood,
  inDatabase,
  pretendBank,
  pretendMigrations,
  pretendProvider,
} from "../src/pretend/index.ts";
import type { PaymentProvider } from "../src/provider/index.ts";
import {
  afterDeletingLayer,
  Books,
  noticeRoute,
  paymentRoutes,
  paymentsLayer,
  paymentsModule,
  Providers,
} from "../src/runtime.ts";
import { atTime } from "./clock.ts";
import { fragile, Life } from "./fragile-database.ts";

declare global {
  namespace Cloudflare {
    interface Env {
      DB: D1Database;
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
  format: 1,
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
    lockers: records({ number: { kind: "number" } }, { unique: [["number"]] }),
    horses: records({ name: text }, { owned: true }),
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
    ],
    jobs: [],
    actions: [],
    reports: [],
    workflows: [],
  },
};

const Heard = Schema.Struct({
  handler: Schema.String,
  input: Schema.Record(Schema.String, Schema.Json),
});
const readHeard = Schema.decodeUnknownSync(Heard);

type StartInput = PaymentsInput<"payments.start">;
export type Sale = Partial<Omit<StartInput, "amount" | "buyer">> & {
  readonly amount?: number;
  readonly currency?: string;
  readonly email?: string;
};
export const money = (minor: number, currency = "GBP"): WireMoney => ({
  $money: [minor, currency],
});

/** Somebody's address and account, from their first name. */
const emailOf = (name: string) => `${name}@home.example`;

interface Options {
  readonly definition?: SiteDefinition;
  /** Where the bank differs from the pretend one, such as a charge that takes days. */
  readonly bankIs?: Partial<PaymentProvider>;
}

/** A site with real records, access and pages, a pretend bank, and a clock that the test moves. */
export async function openSite({ definition: site = definition, bankIs }: Options = {}) {
  let now = Date.parse("2027-03-10T09:00:00Z");
  const life = new Life();
  let account = "first";
  const queue: JobMessage[] = [];
  const later: Effect.Effect<void>[] = [];
  const events: { readonly name: string; readonly event: (typeof Heard.Type)["input"] }[] = [];
  const emails: NewEmail[] = [];
  const sent = new Set<string>();

  const people = Layer.effectContext(
    Effect.map(Database, ({ sql }) => {
      const id = Effect.map(Call, ({ visitor }) => visitor?.session ?? null);
      const describe = (ids: readonly string[]) =>
        Effect.succeed(
          new Map(ids.map((name) => [name, { id: name, email: emailOf(name), name: null }])),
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
          findByEmail: (email) => Effect.succeed(email.split("@")[0] ?? null),
          exists: () => sql<object>`SELECT 1`,
        }),
      );
    }),
  );
  const noFiles = Layer.succeed(Files, {
    save: () => Effect.die(new Error("Nobody uploads here.")),
    readBytes: () => Effect.undefined,
    use: () => [],
    forget: () => Effect.runSync(Effect.die(new Error("Nothing is deleted for good here."))),
    erase: () => Effect.succeed([]),
    usersOf: () => Effect.succeed([]),
    describe: () => Effect.succeed(new Map()),
  });
  const noSite = Layer.succeed(Site, {
    address,
    run: () => Effect.die(new Error("A test reads what the site would hear.")),
  });
  const inbox = Layer.succeed(Email, {
    send: (email) =>
      Effect.sync(() => {
        life.check();
        if (email.once !== undefined && sent.has(email.once)) return;
        if (email.once !== undefined) sent.add(email.once);
        emails.push(email);
      }),
    sendToStaff: () => Effect.die(new Error("Payments write to buyers only.")),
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
            mood: Effect.andThen(alive, bank.mood),
            openCheckout: (checkout) => lasts(bank.openCheckout(checkout)),
            closeCheckout: (id) => lasts(bank.closeCheckout(id)),
            makeCharge: (charge) => lasts(bank.makeCharge(charge)),
            refund: (refund) => lasts(bank.refund(refund)),
          },
        });
      return Providers.of({
        about: (name) => ({ title: name, settings: {}, learnsAddress: true }),
        missing: () => Effect.succeed([]),
        get: (name) => Effect.sync(() => ({ ...provider(name === "by_link"), ...bankIs, account })),
      });
    }),
  );
  const kernel = Events.layer.pipe(
    Layer.provideMerge(
      Jobs.layer({
        sendBatch: async (messages) => {
          life.check();
          queue.push(...messages.map(({ body }) => body));
        },
      }),
    ),
    Layer.provideMerge(
      Layer.mergeAll(
        noFiles,
        inbox,
        noSite,
        Studio.layer(address),
        Limits.layer(Redacted.make("key")),
      ),
    ),
    Layer.provideMerge(people),
    Layer.provideMerge(Database.layer(fragile(env.DB, life))),
  );
  const app = paymentsLayer.pipe(
    Layer.provideMerge(accessLayer),
    Layer.provideMerge(dataLayer),
    Layer.provideMerge(afterDeletingLayer),
    Layer.provideMerge(providers),
    Layer.provideMerge(Books.layer),
    Layer.provideMerge(kernel),
  );
  type Services = Layer.Success<typeof app>;
  const context: Context.Context<Services> = await Effect.runPromise(
    Effect.scoped(Layer.build(app)),
  );
  const runtime = <A, E>(work: Effect.Effect<A, E, Services>) =>
    Effect.runPromise(atTime(() => now, Effect.provideContext(work, context)));

  const module = paymentsModule((title) => ({ title, settings: {}, learnsAddress: true }));
  await runtime(
    migrate([
      { module: "releases", migrations: releaseMigrations },
      { module: "jobs", migrations: jobMigrations },
      { module: "limits", migrations: limitsModule.migrations },
      { module: "pretend", migrations: pretendMigrations },
      ...[dataModule, accessModule, module].map(({ id, migrations }) => ({
        module: id,
        migrations,
      })),
    ]),
  );
  await runtime(
    Effect.gen(function* () {
      yield* dataModule.prepare?.(site) ?? Effect.void;
      yield* activateRelease(yield* addRelease(site), []);
    }),
  );
  const release = await runtime(findRelease("live"));

  /** Runs something for one caller, and then what it left for later. */
  const during = async <A, E>(
    work: Effect.Effect<A, E, Services | Call>,
    visitor: Visitor | null = null,
    language: TextLanguage = "en",
  ) => {
    const call = Call.of({
      release,
      visitor,
      staff: {
        id: "mira",
        name: "Mira",
        email: "mira@school.example",
        areas: ["money"],
        language,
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

  const jobs = dispatcherOf([dataModule, accessModule, module].flatMap((one) => one.jobs ?? []));
  const siteCalls = dispatcherOf(
    [dataModule, accessModule, module].flatMap((one) => one.calls ?? []),
  );
  const staffCalls = dispatcherOf(module.staff ? [module.staff] : []);

  /** Jobs that ended with something nobody expected. */
  const failures: string[] = [];
  /** The queue brings these again. */
  const unfinished: JobMessage[] = [];
  /** Runs everything that the queue has, and what that adds. */
  const drain = async () => {
    queue.push(...unfinished.splice(0));
    for (let message = queue.shift(); message; message = queue.shift()) {
      if (message.name === "site.run") {
        const { handler, input } = readHeard(message.payload);
        events.push({ name: handler.replace("event:", ""), event: input });
        continue;
      }
      const finished = await during(deliver({ message, attempts: 1, dead: false }, jobs.run)).catch(
        () => false,
      );
      if (finished) continue;
      unfinished.push(message);
      if (life.isOver) return;
      failures.push(message.name);
    }
  };
  const sendDue = async () => {
    await during(Effect.flatMap(Jobs, ({ sweep }) => sweep));
    await drain();
  };
  /** What the clock starts every hour. */
  const hourly = async () => {
    for (const { job } of module.schedules?.(site) ?? []) {
      await during(jobs.run(job, {}));
      await drain();
    }
    await sendDue();
  };
  const advanceTo = async (time: number) => {
    await sendDue();
    for (;;) {
      const next = await env.DB.prepare("SELECT min(due_at) AS at FROM pakshi_jobs_saved").first<
        number | null
      >("at");
      if (next === null || next > time) break;
      now = Math.max(now, next);
      await sendDue();
    }
    now = time;
    await hourly();
  };

  const bank = await runtime(Effect.map(inDatabase, pretendBank));

  const pages = HttpRouter.toWebHandler(
    Layer.mergeAll(paymentRoutes, noticeRoute).pipe(
      Layer.provideMerge(Layer.succeedContext(context)),
    ),
    { disableLogger: true },
  );
  const fetchPage = (request: Request, visitor: Visitor) =>
    during(
      Effect.gen(function* () {
        const call = yield* Call;
        const clock = yield* Clock.Clock;
        return yield* Effect.promise(() =>
          pages.handler(request, Context.make(Call, call).pipe(Context.add(Clock.Clock, clock))),
        );
      }),
      visitor,
    );

  const call = <Name extends PaymentsCall["_tag"]>(
    name: Name,
    input: PaymentsInput<Name>,
    visitor: Visitor | null = null,
  ) =>
    during(
      // SAFETY: Every input and answer of these calls is JSON already, and `run` checks both.
      Effect.map(siteCalls.run(name, input as Json), (answer) => answer as Answer<Name>),
      visitor,
    );

  return {
    now: () => now,
    events,
    emails,
    failures,
    life,
    during,
    call,
    /** Reads and writes records as the site does. */
    data: (name: string, input: Json) => during(siteCalls.run(name, input)),
    has: (account: string, collection: string, id = "all") =>
      during(siteCalls.run("access.has", { collection, id, accountId: account })),
    staff: (name: string, input: Json, language?: TextLanguage) =>
      during(staffCalls.run(name, input), null, language),
    /** The owner sets the keys of another merchant account. */
    useAccount: (name: string) => {
      account = name;
    },
    /** What a deployment does once the release is live. */
    goLive: () => during(module.whenLive?.(site) ?? Effect.void),
    /** Runs one job, as the queue does. It can bring the same one twice. */
    job: (name: string, payload: Json) => during(jobs.run(name, payload)),
    /** What people do at the bank, and what the bank does. */
    bank: {
      pay: (id: string, how?: { days?: number; bounces?: boolean }) => runtime(bank.pay(id, how)),
      feel: (mood: Partial<Mood>) => runtime(bank.feel(mood)),
      takeBack: (payment: string, why: "refund" | "dispute", minor: number, currency = "GBP") =>
        runtime(bank.takeBack(payment, why, minor, currency)),
      returnRefund: (id: string) => runtime(bank.returnRefund(id)),
      decide: (id: string, decided: "won" | "lost") => runtime(bank.decide(id, decided)),
      payments: () => runtime(bank.paymentsMade),
      refunds: () => runtime(bank.refundsMade),
      checkouts: () => runtime(bank.checkoutsMade),
      charges: () => runtime(bank.chargesMade),
    },
    advanceTo,
    /** Time passes, and Pakshi doesn't run. */
    sleepUntil: (time: number) => {
      now = time;
    },
    advance: (time: number) => advanceTo(now + time),
    hourly,
    settleDown: sendDue,
    fetchPage,
    /** Copies the site's database, and gives back what puts the copy in its place. */
    backUp: async () => {
      const takenAt = now;
      const { results: tables } = await env.DB.prepare(
        `SELECT name FROM sqlite_master WHERE type = 'table'
          AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '\\_cf%' ESCAPE '\\'
          AND name <> 'pretend_bank'`,
      ).all<{ name: string }>();
      const saved = await Promise.all(
        tables.map(async ({ name }) => ({
          name,
          rows: (await env.DB.prepare(`SELECT * FROM "${name}"`).all()).results,
        })),
      );
      return async () => {
        queue.length = 0;
        const statements = saved.flatMap(({ name, rows }) => [
          env.DB.prepare(`DELETE FROM "${name}"`),
          ...rows.map((row) =>
            env.DB.prepare(
              `INSERT INTO "${name}" (${Object.keys(row)
                .map((column) => `"${column}"`)
                .join(", ")})
                VALUES (${Object.keys(row)
                  .map(() => "?")
                  .join(", ")})`,
            ).bind(...Object.values(row)),
          ),
        ]);
        const mark = env.DB.prepare("INSERT INTO pakshi_restores VALUES (?, ?, ?)");
        await env.DB.batch([...statements, mark.bind(crypto.randomUUID(), takenAt, now)]);
      };
    },
    rows: async (statement: string) => (await env.DB.prepare(statement).all()).results,
  };
}
export type TestSite = Awaited<ReturnType<typeof openSite>>;
type PaymentsCall = RpcGroup.Rpcs<typeof PaymentsCalls>;
type Answer<Name extends PaymentsCall["_tag"]> = Rpc.Success<Rpc.ExtractTag<PaymentsCall, Name>>;
