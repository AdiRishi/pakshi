import { Access } from "@repo/access";
import { accessLayer } from "@repo/access/runtime";
import { AccountDeletion, AccountSections, GuestMoves } from "@repo/accounts";
import { accountsLayer, signedInLayer } from "@repo/accounts/runtime";
import { StaffAddresses } from "@repo/email";
import { emailLayer } from "@repo/email/runtime";
import { filesLayer } from "@repo/files/runtime";
import { Colours } from "@repo/pages";
import { Database, Events, Jobs, Settings, Site } from "@repo/runtime";
import { SiteJobsLayer } from "@repo/runtime/host";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Scheduler from "effect/Scheduler";
import * as Scope from "effect/Scope";

import { bindings, settingValues } from "./bindings.ts";
import { delivery } from "./delivery.ts";
import { simulatedQueue } from "./simulation/queue.ts";

const { DB, FILES, IMAGES, JOBS, SITE, SITE_URL, PAKSHI_SECRET } = bindings;

const kernel = Layer.mergeAll(
  Settings.layer(settingValues),
  Site.layer({
    send: (request) => SITE.fetch(request),
    secret: PAKSHI_SECRET,
    address: SITE_URL,
  }),
  Events.layer.pipe(Layer.provideMerge(Jobs.layer(JOBS ?? simulatedQueue(DB)))),
).pipe(Layer.provideMerge(Database.layer(DB)));

/** What the modules do when somebody signs in, looks at their account or deletes it. */
const accountHooks = Layer.mergeAll(
  Layer.succeed(GuestMoves, { move: () => Effect.succeed([]) }),
  Layer.succeed(AccountSections, { show: () => Effect.succeed([]) }),
  Layer.effect(
    AccountDeletion,
    Effect.map(Access, ({ forget }) =>
      AccountDeletion.of({ prepare: (accountId) => Effect.succeed(forget(accountId)) }),
    ),
  ),
);

/** The handlers of all modules, with the services that they use. */
const services = Layer.mergeAll(SiteJobsLayer, emailLayer, accountsLayer, Colours.layer).pipe(
  Layer.provideMerge(accountHooks),
  Layer.provideMerge(accessLayer),
  Layer.provideMerge(signedInLayer),
  Layer.provideMerge(
    filesLayer({ bucket: FILES, images: IMAGES, secret: Redacted.make(PAKSHI_SECRET) }),
  ),
  // The staff module tells who wants them. Until it is there, nobody does.
  Layer.provideMerge(
    Layer.mergeAll(delivery, Layer.succeed(StaffAddresses, { list: Effect.succeed([]) })),
  ),
  Layer.provideMerge(Layer.mergeAll(kernel, FetchHttpClient.layer)),
  // One isolate answers many requests, and work for one must never wait in the queue of another.
  Layer.provideMerge(Layer.succeed(Scheduler.Scheduler, new Scheduler.MixedScheduler("sync"))),
);

export type Services = Layer.Success<typeof services>;

/**
 * Built once for each isolate, before the first request. It does no I/O, which a Worker only allows
 * during a request.
 */
export const context = Effect.runSync(Layer.buildWithScope(services, Scope.makeUnsafe()));
