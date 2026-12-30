import { connect } from "@pakshi/module/added";
import { contract, job, operation } from "@pakshi/module/contract";
import { accounts } from "@pakshi/module/contracts";
import { goOn, html, pageRoutes, show } from "@pakshi/module/pages";
import {
  answerTo,
  Call,
  defineModule,
  doing,
  Jobs,
  type FindAttention,
  type Module,
  Site,
} from "@pakshi/module/runtime";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

const booking = contract("school-booking", {
  operations: {
    confirm: operation({
      says: "Confirm a seat.",
      input: { seat: Schema.Int },
      output: Schema.String,
    }),
  },
});
const parts = {
  migrations: [],
  handlers: { confirm: ({ seat }: { seat: number }) => Effect.succeed(String(seat)) },
} as const;
const withHooks = { ...booking, hooks: { confirmed: booking.operations.confirm } };
// @ts-expect-error Installing a hand-written contract cannot add hooks.
defineModule(withHooks, parts);

const lifecycle = { prepare: () => Effect.void };
// @ts-expect-error The adapter never runs prepare, even when supplied through a spread.
defineModule(booking, { ...parts, ...lifecycle });
defineModule(booking, {
  ...parts,
  // @ts-expect-error Only the host decides which modules to install.
  installWhen: () => false,
});
// @ts-expect-error A manual declaration cannot opt into a release callback either.
const manual: Module = { id: booking.id, migrations: [], whenLive: () => Effect.void };
connect([manual]);

const sms = Context.Service<{ send: () => void }>("school/Sms");
const notify = job("school-booking.notify", { seat: Schema.Int });
const send = () => sms.useSync(({ send }) => send());
const viaSms = { ...parts, handlers: { confirm: () => Effect.as(send(), "Sent") } };
const reminders = { ...parts, jobs: [doing(notify, send)] };
const welcome = { ...parts, answers: [answerTo(accounts, "claimed", send)] };

// @ts-expect-error The adapter cannot supply the school's SMS service.
// oxlint-disable-next-line effecttsgo/missing-effect-context
defineModule(booking, viaSms);
// @ts-expect-error The adapter cannot supply it to a job either.
// oxlint-disable-next-line effecttsgo/missing-effect-context
defineModule(booking, reminders);
// @ts-expect-error An answer needs the same services as an operation.
defineModule(booking, welcome);

declare const call: Effect.Success<typeof Call>;
declare const jobs: Effect.Success<typeof Jobs>;
declare const site: Effect.Success<typeof Site>;
// @ts-expect-error Schedule a job for work after the request.
call.after(Effect.void);
// @ts-expect-error Secret job storage is private to the Runtime.
jobs.saveSecret(notify, { seat: 3 }, {});
// @ts-expect-error Installed modules cannot retry someone else's failed work.
jobs.runAgain(["reminder"]);
// @ts-expect-error The adapter only supplies the site's address.
site.run("send", {});

const simple: Module = defineModule(booking, parts);
const withJobs: Module<Jobs> = defineModule(booking, {
  migrations: [],
  handlers: {
    confirm: ({ seat }) =>
      Jobs.use(({ send }) => Effect.as(send(notify, { seat }), seat.toFixed())),
  },
});
connect([simple]);
connect([withJobs]);

const attention: FindAttention<never> = Effect.succeed([]);

const installed = connect([
  defineModule(booking, {
    ...parts,
    attention,
    pages: pageRoutes([
      {
        method: "GET",
        path: "/pakshi/modules/school-booking/seats",
        answer: (visit) => Call.use(({ visitor }) => goOn(visit, visitor ? "/seats" : "/join")),
      },
    ]),
    answers: [answerTo(accounts, "claimed", () => Effect.void)],
    jobs: [doing(notify, () => Effect.void)],
    explainJob: () => ({ needs: "settings.edit", title: "Reminder not sent", isQuiet: true }),
    schedules: ({ timeZone }) => [
      { name: notify._tag, job: notify._tag, payload: { seat: 3 }, cron: "0 8 * * *", timeZone },
    ],
  }),
]);
export const quiet: true | undefined = installed.modules[0]?.explainJob?.(notify._tag, {
  seat: 3,
}).isQuiet;

const seatsPage = pageRoutes([
  {
    method: "GET",
    path: "/pakshi/modules/school-booking/available",
    answer: (visit) => show(visit, { title: "Seats", body: html`<p>Open</p>` }),
  },
]);
connect([defineModule(booking, { ...parts, pages: seatsPage })]);

const smsPage = pageRoutes([
  {
    method: "POST",
    path: "/pakshi/modules/school-booking/notify",
    answer: (visit) => Effect.andThen(send(), goOn(visit, "/seats")),
  },
]);
// @ts-expect-error The adapter cannot supply SMS to page handlers.
// oxlint-disable-next-line effecttsgo/missing-layer-context
defineModule(booking, { ...parts, pages: smsPage });
