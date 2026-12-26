import type { Access } from "@repo/access";
import type { Accounts, CurrentAccount } from "@repo/accounts";
import { accounts } from "@repo/accounts/contract";
import type { Records } from "@repo/data";
import { type SiteDefinition } from "@repo/definition";
import { checkProviders } from "@repo/definition/check";
import type { Email } from "@repo/email";
import { invoices } from "@repo/invoices/contract";
import { calls } from "@repo/module/contract";
import {
  answerTo,
  type Call,
  Database,
  type Events,
  type Jobs,
  type Limits,
  type Module,
  type Modules,
  Refusal,
  type Site,
} from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import { closeBooks, moveBooks, readdressBooks, showBooks, whatTheyPaid } from "./accounts.ts";
import { Books } from "./books/books.ts";
import { migrations } from "./books/tables.ts";
import { PaymentsCalls } from "./contract/index.ts";
import { PaymentsStaffCalls } from "./contract/staff.ts";
import { actJob, compareJob, sweepJob } from "./jobs.ts";
import { compareAll } from "./notices/compare.ts";
import { noticeRoute, readAgain } from "./notices/receive.ts";
import { sweep } from "./notices/sweep.ts";
import { connectProvider } from "./notices/webhooks.ts";
import { paymentRoutes } from "./page/routes.ts";
import { type FindProvider, Providers, providersIn } from "./providers.ts";
import {
  cancel,
  getPayment,
  listArrived,
  listBills,
  listPayments,
  listSubscriptions,
} from "./reading/calls.ts";
import { sendIfLate, sendLateDocument } from "./receipts/documents.ts";
import { paymentEmails } from "./receipts/emails.ts";
import { issueAgain, sendNews } from "./receipts/news.ts";
import { refund } from "./refunding/refund.ts";
import { sendRefund } from "./refunding/send.ts";
import { compareTakenBack } from "./refunding/taken-back.ts";
import { doWhatIsDue } from "./renewing/due.ts";
import { settle } from "./settling/settle.ts";
import { moneyAbout } from "./staff/about.ts";
import { alertsAbout, findAttention, findWaiting, markSolved } from "./staff/alerts.ts";
import { exportPayments } from "./staff/export.ts";
import { findPayments } from "./staff/finds.ts";
import { searchMemberships, showMembership, stopMembership } from "./staff/memberships.ts";
import { searchPayments, showPayment } from "./staff/payments.ts";
import { listProviders } from "./staff/providers.ts";
import {
  prepareRefund,
  refundAgain,
  refundByStaff,
  refundIsDone,
  refundWasMarked,
} from "./staff/refund.ts";
import { paymentThing, subscriptionThing } from "./staff/things.ts";
import { start } from "./starting/start.ts";
import { forStaff } from "./texts/staff/index.ts";

const PaymentsJobs = calls(actJob, sweepJob, compareJob);

/** Stops a release that would leave subscriptions without anybody who can charge them. */
const checkRenewals = Effect.fnUntraced(function* ({ payments }: SiteDefinition) {
  const { sql } = yield* Database;
  const kept = Object.keys(payments?.currencies ?? {});
  const [renewing] = yield* sql<{ currency: string; count: number }>`
    SELECT currency, count(*) AS count FROM payments_subscriptions
    WHERE state IN ('active', 'waiting') AND renews = 1
      AND currency NOT IN (SELECT value FROM json_each(${JSON.stringify(kept)}))
    GROUP BY currency`.pipe(Effect.orDie);
  if (renewing)
    return yield* new Refusal({
      code: "invalid",
      message: `${renewing.count} subscriptions renew in ${renewing.currency}, and this release no longer takes it.`,
      fix: `Keep ${renewing.currency} in payments.currencies until they have ended. Staff can stop them in Studio.`,
    });
});

const connectProviders = Effect.fn("payments.connect")(function* (site: SiteDefinition) {
  const { missing } = yield* Providers;
  for (const name of providersIn(site)) {
    // The site is online before its owner has these keys, and saving the last one runs this again.
    if ((yield* missing(name)).length) continue;
    yield* connectProvider(name).pipe(
      Effect.catchTags({
        ProviderRefused: ({ message }) => Effect.fail(new Refusal({ code: "invalid", message })),
        // The job tries again.
        ProviderUnclear: (error) => Effect.die(error),
        SqlError: (error) => Effect.die(error),
      }),
    );
  }
});

/** `find` describes the providers, because they are other modules. */
export const paymentsModule = (find: FindProvider): Module<PaymentsServices> => ({
  id: "payments",
  migrations,
  // Pakshi makes these secrets again when a release goes live.
  backup: { without: ["payments_webhooks"] },
  calls: PaymentsCalls,
  staff: PaymentsStaffCalls,
  things: { payment: paymentThing, subscription: subscriptionThing },
  jobs: PaymentsJobs,
  answers: [
    answerTo(accounts, "moved", moveBooks),
    answerTo(accounts, "readdressed", readdressBooks),
    answerTo(accounts, "erased", closeBooks),
    answerTo(accounts, "opens", whatTheyPaid),
    answerTo(accounts, "section", showBooks),
    answerTo(invoices, "issued", sendIfLate),
  ],
  pages: Layer.mergeAll(paymentRoutes, noticeRoute),
  emails: paymentEmails,
  prepare: Effect.fn("payments.prepare")(function* (site) {
    const unknown = providersIn(site).find((name) => find(site, name) === null);
    if (unknown !== undefined)
      return yield* new Refusal({
        code: "invalid",
        message: `payments.currencies names "${unknown}", and Pakshi can't collect money with that.`,
        fix: "Use stripe, razorpay, mips or a provider made with definePaymentProvider.",
      });
    const [problem] = checkProviders(site);
    if (problem !== undefined) return yield* new Refusal({ code: "invalid", message: problem });
    yield* checkRenewals(site);
  }),
  whenLive: connectProviders,
  finds: findPayments,
  waits: findWaiting,
  attention: findAttention,
  explainJob: () => ({
    needs: "payments.record",
    title: forStaff.said("job.unfinished"),
    advice: forStaff.said("job.advice"),
  }),
  schedules: ({ payments }) =>
    payments
      ? [
          { name: "payments.sweep", job: sweepJob._tag, minute: 17 },
          { name: "payments.compare", job: compareJob._tag, minute: 37 },
        ].map(({ name, job, minute }) => ({
          name,
          job,
          payload: {},
          cron: `${minute} * * * *`,
          timeZone: "UTC",
        }))
      : [],
});

/** What this module uses of others. */
export type PaymentsServices =
  | Books
  | Database
  | Records
  | Access
  | Accounts
  | CurrentAccount
  | Email
  | Events
  | Jobs
  | Limits
  | Modules
  | Providers
  | Site;

const isUnexpected = <Failure>(error: Failure): error is Exclude<Failure, Refusal> =>
  !Schema.is(Refusal)(error);

/** What nobody can expect goes to the log, and a job that ends like this runs again. */
const inModule = Effect.map(
  Effect.context<PaymentsServices>(),
  (services) =>
    <Input, Output, Failure>(
      run: (input: Input) => Effect.Effect<Output, Failure, PaymentsServices | Call>,
    ) =>
    (input: Input) =>
      run(input).pipe(Effect.catchIf(isUnexpected, Effect.die), Effect.provideContext(services)),
);

const siteCalls = PaymentsCalls.toLayer(
  Effect.map(inModule, (handle) => ({
    "payments.start": handle(start),
    "payments.get": handle(getPayment),
    "payments.list": handle(listPayments),
    "payments.all": handle(listArrived),
    "payments.bills": handle(listBills),
    "payments.refund": handle(refund),
    "payments.subscriptions": handle(listSubscriptions),
    "payments.cancel": handle(cancel),
  })),
);

const staffCalls = PaymentsStaffCalls.toLayer(
  Effect.map(inModule, (handle) => ({
    "money.payments": handle(searchPayments),
    "money.payment": handle(showPayment),
    "money.memberships": handle(searchMemberships),
    "money.membership": handle(showMembership),
    "money.about": handle(moneyAbout),
    "money.prepare_refund": handle(prepareRefund),
    "money.refund": handle(refundByStaff),
    "money.refund_is_done": handle(refundIsDone),
    "money.refund_again": handle(refundAgain),
    "money.refund_was_marked": handle(refundWasMarked),
    "money.stop": handle(stopMembership),
    "money.alerts": handle(() => alertsAbout()),
    "money.solved": handle(markSolved),
    "money.providers": handle(() => listProviders),
    "money.export": handle(exportPayments),
  })),
);

const lookAtTakenBack = Effect.fnUntraced(function* (id: string) {
  const found = yield* (yield* Books).attempts.one(id);
  if (found) yield* compareTakenBack(found);
});

const jobs = PaymentsJobs.toLayer(
  Effect.map(inModule, (handle) => ({
    "payments.act": handle(({ what, id }) => {
      switch (what) {
        case "attempt":
          return Effect.asVoid(settle(id, { scheduled: true }));
        case "subscription":
          return Effect.asVoid(doWhatIsDue(id));
        case "refund":
          return Effect.asVoid(sendRefund(id));
        case "taken_back":
          return lookAtTakenBack(id);
        case "news":
          return sendNews(id);
        case "notice":
          return readAgain(id);
        case "document":
          return issueAgain(id);
        case "late_document":
          return sendLateDocument(id);
      }
    }),
    "payments.sweep": handle(() => sweep),
    "payments.compare": handle(() => compareAll),
  })),
);

/** Answers the calls and jobs. */
export const paymentsLayer = Layer.mergeAll(siteCalls, staffCalls, jobs);
