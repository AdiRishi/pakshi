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
import { colourCallsLayer, Colours } from "@repo/pages";
import { Database, Events, Jobs, Limits, Settings, Site } from "@repo/runtime";
import { attentionLayer, SiteJobsLayer } from "@repo/runtime/host";
import { staffAddresses, staffLayer } from "@repo/staff/runtime";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Scheduler from "effect/Scheduler";
import * as Scope from "effect/Scope";

import { bindings, settingValues } from "./bindings.ts";
import { delivery } from "./delivery.ts";
import { modules } from "./modules.ts";
import { simulatedQueue } from "./simulation/queue.ts";

const { DB, FILES, IMAGES, JOBS, SITE, SITE_ADDRESS, PAKSHI_KEY, PAKSHI_SECRET } = bindings;
const key = Redacted.make(PAKSHI_KEY);

const kernel = Layer.mergeAll(
  Limits.layer(key),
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
  Layer.succeed(GuestMoves, { move: () => Effect.succeed([]) }),
  Layer.succeed(AccountSections, { show: () => Effect.succeed([]) }),
  Layer.effect(
    AccountDeletion,
    Effect.gen(function* () {
      const { forget } = yield* Access;
      const { deleteAllOf } = yield* Records;
      return AccountDeletion.of({
        prepare: (accountId) =>
          deleteAllOf(accountId).pipe(
            // Nothing can stop these deletions, so a refusal is a mistake in the data module.
            Effect.catchTag("Refusal", Effect.die),
            Effect.map((records) => [...records, ...forget(accountId)]),
          ),
      });
    }),
  ),
);

/** The handlers of all modules, with the services that they use. What is lower knows nothing above. */
const services = Layer.mergeAll(
  SiteJobsLayer,
  staffLayer({ db: DB, secret: key }),
  accountsLayer,
  colourCallsLayer,
  attentionLayer(modules),
).pipe(
  Layer.provideMerge(accountHooks),
  Layer.provideMerge(Layer.mergeAll(accessLayer, dataLayer)),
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
