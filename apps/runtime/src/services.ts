import { Access } from "@repo/access";
import { accessLayer } from "@repo/access/runtime";
import {
  AccountDeletion,
  Accounts,
  AccountSections,
  CurrentAccount,
  GuestMoves,
} from "@repo/accounts";
import { accountsLayer, signedInLayer } from "@repo/accounts/runtime";
import { dataLayer, Accounts as DataAccounts, Records } from "@repo/data";
import { emailLayer } from "@repo/email/runtime";
import { filesLayer } from "@repo/files/runtime";
import { Colours } from "@repo/pages";
import {
  accountHooks as paymentHooks,
  afterDeletingLayer,
  paymentsLayer,
  type PaymentsServices,
  SiteAddress,
} from "@repo/payments/runtime";
import { Database, Events, Jobs, Settings, Site } from "@repo/runtime";
import { SiteJobsLayer } from "@repo/runtime/host";
import { staffAddresses, staffLayer } from "@repo/staff/runtime";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Scheduler from "effect/Scheduler";
import * as Scope from "effect/Scope";

import { bindings, settingValues } from "./bindings.ts";
import { delivery } from "./delivery.ts";
import { providers } from "./providers.ts";
import { simulatedQueue } from "./simulation/queue.ts";

const { DB, FILES, IMAGES, JOBS, SITE, SITE_ADDRESS, SIMULATED } = bindings;
const { PAKSHI_KEY, PAKSHI_SECRET } = bindings;
const key = Redacted.make(PAKSHI_KEY);

const kernel = Layer.mergeAll(
  Settings.layer(settingValues),
  Site.layer({
    send: (request) => SITE.fetch(request),
    secret: PAKSHI_SECRET,
    address: SITE_ADDRESS,
  }),
  Events.layer.pipe(Layer.provideMerge(Jobs.layer(JOBS ?? simulatedQueue(DB)))),
  FetchHttpClient.layer,
  // One isolate answers many requests, and work for one must never wait in the queue of another.
  Layer.succeed(Scheduler.Scheduler, new Scheduler.MixedScheduler("sync")),
).pipe(Layer.provideMerge(Database.layer(DB)));

/** What the data module asks about the people who sign in. */
const accountsForData = Layer.effect(
  DataAccounts,
  Effect.gen(function* () {
    const { id } = yield* CurrentAccount;
    const { describe } = yield* Accounts;
    return DataAccounts.of({ current: id, describe });
  }),
);

/** What the modules do when somebody signs in, looks at their account or deletes it. */
const accountHooks = Layer.mergeAll(
  Layer.effect(
    GuestMoves,
    Effect.map(Effect.context<PaymentsServices>(), (context) => ({
      move: (guest, accountId) =>
        Effect.provideContext(paymentHooks.move(guest, accountId), context),
    })),
  ),
  Layer.effect(
    AccountSections,
    Effect.map(Effect.context<PaymentsServices>(), (context) => ({
      show: (accountId, visit) =>
        paymentHooks.show(accountId, visit).pipe(Effect.orDie, Effect.provideContext(context)),
    })),
  ),
  Layer.effect(
    AccountDeletion,
    Effect.gen(function* () {
      const { forget } = yield* Access;
      const { deleteAllOf } = yield* Records;
      const context = yield* Effect.context<PaymentsServices>();
      return AccountDeletion.of({
        prepare: Effect.fnUntraced(function* (accountId) {
          // Subscriptions end first, or the deletion of their records would end them another way.
          const payments = yield* paymentHooks
            .deleted(accountId)
            .pipe(Effect.provideContext(context));
          const records = yield* deleteAllOf(accountId).pipe(
            // Nothing can stop these deletions, so a refusal is a mistake in the data module.
            Effect.catchTag("Refusal", Effect.die),
          );
          return [...payments, ...records, ...forget(accountId)];
        }),
      });
    }),
  ),
);

/** The handlers of all modules, with the services that they use. What is lower knows nothing above. */
const services = Layer.mergeAll(
  SiteJobsLayer,
  staffLayer({ db: DB, secret: key }),
  accountsLayer,
  paymentsLayer,
).pipe(
  Layer.provideMerge(accountHooks),
  Layer.provideMerge(Layer.mergeAll(accessLayer, dataLayer)),
  Layer.provideMerge(
    Layer.mergeAll(
      afterDeletingLayer,
      providers(Boolean(SIMULATED)),
      Layer.succeed(SiteAddress, new URL(SITE_ADDRESS)),
    ),
  ),
  Layer.provideMerge(accountsForData),
  Layer.provideMerge(signedInLayer),
  Layer.provideMerge(
    Layer.mergeAll(
      emailLayer,
      filesLayer({ bucket: FILES, images: IMAGES, secret: key }),
      Colours.layer,
    ),
  ),
  Layer.provideMerge(Layer.mergeAll(delivery, staffAddresses)),
  Layer.provideMerge(kernel),
);

export type Services = Layer.Success<typeof services>;

/**
 * Built once for each isolate, before the first request. It does no I/O, which a Worker only allows
 * during a request.
 */
export const context = Effect.runSync(Layer.buildWithScope(services, Scope.makeUnsafe()));
