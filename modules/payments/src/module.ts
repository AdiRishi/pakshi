import type { Access } from "@repo/access";
import type { Accounts, CurrentAccount } from "@repo/accounts";
import { accounts } from "@repo/accounts/contract";
import type { Collections } from "@repo/data";
import { records } from "@repo/data/contract";
import { type SiteDefinition } from "@repo/definition";
import { checkProviders } from "@repo/definition/check";
import type { Email } from "@repo/email";
import type { Files } from "@repo/files";
import { invoices } from "@repo/invoices/contract";
import { payloadVersion } from "@repo/module/host";
import {
  isOneOf,
  nightly,
  answerTo,
  choosing,
  Database,
  defineModule,
  doing,
  type Events,
  type Jobs,
  type Limits,
  type Module,
  type Modules,
  Refusal,
  RetryJob,
  rowsOf,
  type Site,
} from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import {
  closeBooks,
  moveBooks,
  claimBooks,
  readdressBooks,
  showBooks,
  whatTheyPaid,
} from "./accounts.ts";
import type { Books } from "./books/books.ts";
import { copyBooks } from "./books/personal.ts";
import { migrations } from "./books/tables.ts";
import { orderMoney, payments } from "./contract/index.ts";
import { MembershipsAsked, money, PaymentsAsked } from "./contract/staff.ts";
import {
  compareJob,
  compareSoon,
  documentJob,
  lateDocumentJob,
  newsJob,
  noticeJob,
  remindJob,
  renewJob,
  scheduleJob,
  sendRefundJob,
  settleJob,
  sweepJob,
  takenBackJob,
} from "./jobs.ts";
import { compareAll, lookAtTakenBack } from "./notices/compare.ts";
import { noticeRoute, readAgain } from "./notices/receive.ts";
import { sweep } from "./notices/sweep.ts";
import { connectProvider } from "./notices/webhooks.ts";
import { paymentRoutes } from "./page/routes.ts";
import type { ProviderUnclear } from "./provider/index.ts";
import { type FindProvider, Providers, providersIn } from "./providers.ts";
import {
  cancel,
  getPayment,
  listArrived,
  listBills,
  listPayments,
  listSubscriptions,
} from "./reading/calls.ts";
import { paymentsOfOrder } from "./reading/for-order.ts";
import { sendIfLate, sendLateDocument } from "./receipts/documents.ts";
import { paymentEmails } from "./receipts/emails.ts";
import { issueAgain, sendNews } from "./receipts/news.ts";
import { closeForRecords, whenPaidFor } from "./refunding/for-records.ts";
import { refund } from "./refunding/refund.ts";
import { sendRefund } from "./refunding/send.ts";
import { doWhatIsDue } from "./renewing/due.ts";
import { reconcileSchedule } from "./renewing/schedule.ts";
import { settle } from "./settling/settle.ts";
import { moneyAbout } from "./staff/about.ts";
import { findAttention, findWaiting, listAlerts, markSolved } from "./staff/alerts.ts";
import {
  askForMoney,
  lookAgain,
  prepareRecord,
  recordPayment,
  recordWasAMistake,
  takeBillBack,
} from "./staff/by-hand.ts";
import { correctInvoice, prepareCorrection } from "./staff/correct-invoice.ts";
import { exportPayments } from "./staff/export.ts";
import { findPayments } from "./staff/finds.ts";
import {
  chooseMemberships,
  endPause,
  pauseMembership,
  searchMemberships,
  showMembership,
  stopMembership,
} from "./staff/memberships.ts";
import { choosePayments, searchPayments, showPayment } from "./staff/payments.ts";
import { checkPayout, showPayout, showPayouts } from "./staff/payouts.ts";
import { listMethods, listProviders } from "./staff/providers.ts";
import {
  prepareRefund,
  refundAgain,
  refundByStaff,
  giveBackUncounted,
  refundIsDone,
  refundWasMarked,
} from "./staff/refund.ts";
import { paymentThing, payoutThing, subscriptionThing } from "./staff/things.ts";
import { cashNeverCame, takeCash } from "./starting/at-the-door.ts";
import { remindOfBill } from "./starting/due.ts";
import { nameOrder, preparePayment, startPayment } from "./starting/for-order.ts";
import { start } from "./starting/start.ts";
import { forStaff } from "./texts/staff/index.ts";

const readRenewing = rowsOf(Schema.Struct({ currency: Schema.String, count: Schema.Int }));

/** Stops a release that would leave subscriptions without anybody who can charge them. */
const checkRenewals = Effect.fnUntraced(function* ({ payments }: SiteDefinition) {
  const { sql } = yield* Database;
  const kept = Object.keys(payments?.currencies ?? {});
  const [renewing] = yield* readRenewing(sql`
    SELECT currency, count(*) AS count FROM payments_subscriptions
    WHERE state IN ('active', 'waiting') AND renews = 1
      AND NOT ${isOneOf(sql, "currency", kept)}
    GROUP BY currency`).pipe(Effect.orDie);
  if (renewing)
    return yield* new Refusal({
      code: "invalid",
      message: `${renewing.count} subscriptions renew in ${renewing.currency}, and this release no longer takes it.`,
      fix: `Keep ${renewing.currency} in payments.currencies until they have ended. Staff can stop them in Studio.`,
    });
});

const retryProvider = ({ message }: ProviderUnclear) => new RetryJob({ message });

const connectProviders = Effect.fn("payments.connect")(function* (site: SiteDefinition) {
  const { missing } = yield* Providers;
  // Somebody may have changed a key, and then an alert about the old one is over.
  if (site.payments) yield* Effect.orDie(compareSoon);
  for (const name of providersIn(site)) {
    // The site is online before its owner has these keys, and saving the last one runs this again.
    if ((yield* missing(name)).length) continue;
    yield* connectProvider(name).pipe(
      Effect.catchTags({
        ProviderRefused: ({ message }) => Effect.fail(new Refusal({ code: "invalid", message })),
        ProviderUnclear: retryProvider,
        SqlError: (error) => Effect.die(error),
      }),
    );
  }
});

/** What this module uses of others. */
export type PaymentsServices =
  | Books
  | Database
  | Access
  | Accounts
  | CurrentAccount
  | Collections
  | Files
  | Email
  | Events
  | Jobs
  | Limits
  | Modules
  | Providers
  | Site;

/** What staff do with money. It belongs to this module, and has a contract of its own for Studio. */
const forStudio = defineModule(money, {
  migrations: [],
  chooses: {
    "money.payments": choosing(PaymentsAsked, choosePayments),
    "money.memberships": choosing(MembershipsAsked, chooseMemberships),
  },
  handlers: {
    payments: searchPayments,
    payment: showPayment,
    memberships: searchMemberships,
    membership: showMembership,
    about: moneyAbout,
    ask: askForMoney,
    take_bill_back: takeBillBack,
    prepare_record: prepareRecord,
    record: recordPayment,
    look_again: lookAgain,
    was_a_mistake: recordWasAMistake,
    prepare_refund: prepareRefund,
    refund: refundByStaff,
    give_back: giveBackUncounted,
    refund_is_done: refundIsDone,
    refund_again: refundAgain,
    refund_was_marked: refundWasMarked,
    prepare_correction: prepareCorrection,
    correct_invoice: correctInvoice,
    stop: stopMembership,
    pause: pauseMembership,
    go_on: endPause,
    alerts: listAlerts,
    solved: markSolved,
    providers: () => listProviders,
    methods: () => listMethods,
    payouts: showPayouts,
    payout: showPayout,
    check_payout: checkPayout,
    export: exportPayments,
  },
});

/** What the shop asks about the money of its orders. */
const forOrders = defineModule(orderMoney, {
  migrations: [],
  handlers: {
    prepare: preparePayment,
    start: startPayment,
    balance: (input) => startPayment(input, true),
    cash: takeCash,
    no_cash: cashNeverCame,
    name: nameOrder,
    of: paymentsOfOrder,
  },
});

/** `find` describes the providers, because they are other modules. */
export const paymentsModule = (find: FindProvider): Module<PaymentsServices> => {
  const own = defineModule(payments, {
    migrations,
    installWhen: (site) => !!site.payments,
    // Pakshi makes these secrets again when a release goes live.
    backup: {
      without: ["payments_webhooks"],
      afterwards: [
        // Money can have arrived since, and the night can be far away.
        `INSERT INTO pakshi_jobs (id, name, payload, payload_version, due_at, revision)
          VALUES ('${compareJob._tag}:soon', '${compareJob._tag}', '{}', '${payloadVersion(compareJob.payloadSchema)}', 0, 'afterwards')`,
      ],
    },
    handlers: {
      start,
      get: getPayment,
      list: listPayments,
      all: listArrived,
      bills: listBills,
      refund,
      subscriptions: listSubscriptions,
      cancel,
    },
    things: { payment: paymentThing, subscription: subscriptionThing, payout: payoutThing },
    jobs: [
      doing(settleJob, ({ id }) => Effect.asVoid(settle(id, { scheduled: true }))),
      doing(scheduleJob, ({ id }) => reconcileSchedule(id)),
      doing(renewJob, ({ id }) =>
        doWhatIsDue(id).pipe(Effect.catchTag("ProviderUnclear", retryProvider)),
      ),
      doing(sendRefundJob, ({ id }) => sendRefund(id)),
      doing(takenBackJob, ({ id }) =>
        lookAtTakenBack(id).pipe(Effect.catchTag("ProviderUnclear", retryProvider)),
      ),
      doing(newsJob, ({ id }) => sendNews(id)),
      doing(noticeJob, ({ id }) =>
        readAgain(id).pipe(Effect.catchTag("ProviderUnclear", retryProvider)),
      ),
      doing(remindJob, ({ id }) => remindOfBill(id)),
      doing(documentJob, ({ id }) => issueAgain(id)),
      doing(lateDocumentJob, ({ id }) => sendLateDocument(id)),
      doing(sweepJob, () => sweep),
      doing(compareJob, ({ tries = 0 }) => compareAll(tries)),
    ],
    answers: [
      answerTo(accounts, "moved", moveBooks),
      answerTo(accounts, "readdressed", readdressBooks),
      answerTo(accounts, "claimed", claimBooks),
      answerTo(accounts, "erased", closeBooks),
      answerTo(accounts, "copied", copyBooks),
      answerTo(accounts, "opens", whatTheyPaid),
      answerTo(accounts, "section", showBooks),
      answerTo(invoices, "ready", sendIfLate),
      answerTo(records, "removed", closeForRecords),
      answerTo(records, "needed", whenPaidFor),
    ],
    pages: Layer.mergeAll(paymentRoutes, noticeRoute),
    emails: paymentEmails,
    prepare: Effect.fn("payments.prepare")(function* (site: SiteDefinition) {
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
    // Nobody else would know of a missing invoice or credit note.
    keepsFailures: [documentJob],
    explainJob: (name) => {
      const needs = "payments.record";
      if (name === documentJob._tag || name === lateDocumentJob._tag)
        return {
          needs,
          title: forStaff.said("job.document"),
          advice: forStaff.said("job.documentAdvice"),
        };
      return {
        needs,
        title: forStaff.said("job.unfinished"),
        advice: forStaff.said("job.advice"),
      };
    },
    schedules: (site) =>
      site.payments ? [nightly(sweepJob, site), nightly(compareJob, site)] : [],
  });
  const { operations, chooses } = forStudio;
  return {
    ...own,
    operations: [...own.operations, ...operations, ...forOrders.operations],
    ...(chooses && { chooses }),
  };
};
