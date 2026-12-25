import { StaffAddresses } from "@repo/email";
import { emailLayer } from "@repo/email/runtime";
import { filesLayer } from "@repo/files/runtime";
import { Database, Events, Jobs, Settings, Site } from "@repo/runtime";
import { SiteJobsLayer } from "@repo/runtime/host";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Scheduler from "effect/Scheduler";
import * as Scope from "effect/Scope";

import { bindings, settingValues } from "./bindings.ts";
import { delivery } from "./delivery.ts";
import { simulatedQueue } from "./simulation/queue.ts";

const { DB, FILES, IMAGES, JOBS, SITE, SITE_ADDRESS, PAKSHI_SECRET } = bindings;

const kernel = Layer.mergeAll(
  Settings.layer(settingValues),
  Site.layer({
    send: (request) => SITE.fetch(request),
    secret: PAKSHI_SECRET,
    address: SITE_ADDRESS,
  }),
  Events.layer.pipe(Layer.provideMerge(Jobs.layer(JOBS ?? simulatedQueue(DB)))),
).pipe(Layer.provideMerge(Database.layer(DB)));

/** The handlers of all modules, with the services that they use. */
const services = Layer.mergeAll(SiteJobsLayer, emailLayer).pipe(
  Layer.provideMerge(
    filesLayer({ bucket: FILES, images: IMAGES, secret: Redacted.make(PAKSHI_SECRET) }),
  ),
  // The staff module tells who wants them. Until it is there, nobody does.
  Layer.provideMerge(
    Layer.mergeAll(delivery, Layer.succeed(StaffAddresses, { list: Effect.succeed([]) })),
  ),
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
