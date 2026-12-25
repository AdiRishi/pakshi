import { Accounts, dataLayer } from "@repo/data";
import { emailLayer } from "@repo/email/runtime";
import { filesLayer } from "@repo/files/runtime";
import { Database, Events, Jobs, Limits, Settings, Site } from "@repo/runtime";
import { attentionLayer, SiteJobsLayer } from "@repo/runtime/host";
import { staffAddresses, staffLayer } from "@repo/staff/runtime";
import * as Effect from "effect/Effect";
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
).pipe(Layer.provideMerge(Database.layer(DB)));

/** Until the accounts module is there, nobody is signed in. */
const noAccounts = Layer.succeed(Accounts, {
  current: Effect.succeed(null),
  describe: () => Effect.succeed(new Map()),
});

/** The handlers of all modules, with the services that they use. */
const services = Layer.mergeAll(
  SiteJobsLayer,
  staffLayer({ db: DB, secret: key }),
  attentionLayer(modules),
).pipe(
  Layer.provideMerge(dataLayer),
  Layer.provideMerge(
    Layer.mergeAll(emailLayer, filesLayer({ bucket: FILES, images: IMAGES, secret: key })),
  ),
  Layer.provideMerge(Layer.mergeAll(delivery, staffAddresses, noAccounts)),
  Layer.provideMerge(kernel),
  // One isolate answers many requests, and work for one must never wait in the queue of another.
  Layer.provideMerge(Layer.succeed(Scheduler.Scheduler, new Scheduler.MixedScheduler("sync"))),
);

export type Services = Layer.Success<typeof services>;

/**
 * Built once for each isolate, before the first request. It does no I/O, which a Worker only allows
 * during a request.
 */
export const context = Effect.runSync(Layer.buildWithScope(services, Scope.makeUnsafe()));
