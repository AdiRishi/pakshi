import { emailLayer } from "@repo/email/runtime";
import { filesLayer } from "@repo/files/runtime";
import { Database, Events, Jobs, Settings, Site } from "@repo/runtime";
import { SiteJobsLayer } from "@repo/runtime/host";
import { staffAddresses, staffLayer } from "@repo/staff/runtime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Scheduler from "effect/Scheduler";
import * as Scope from "effect/Scope";

import { bindings, settingValues } from "./bindings.ts";
import { delivery } from "./delivery.ts";
import { simulatedQueue } from "./simulation/queue.ts";

const { DB, FILES, IMAGES, JOBS, SITE, PAKSHI_SECRET } = bindings;

const kernel = Layer.mergeAll(
  Settings.layer(settingValues),
  Site.layer((request) => SITE.fetch(request), PAKSHI_SECRET),
  Events.layer.pipe(Layer.provideMerge(Jobs.layer(JOBS ?? simulatedQueue(DB)))),
).pipe(Layer.provideMerge(Database.layer(DB)));

const secret = Redacted.make(PAKSHI_SECRET);

/** The handlers of all modules, with the services that they use. */
const services = Layer.mergeAll(SiteJobsLayer, staffLayer({ db: DB, secret })).pipe(
  Layer.provideMerge(
    Layer.mergeAll(emailLayer, filesLayer({ bucket: FILES, images: IMAGES, secret })),
  ),
  Layer.provideMerge(Layer.mergeAll(delivery, staffAddresses)),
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
