import { accessServiceLayer } from "@repo/access/runtime";
import { Auth, rateLimitLayer, signedInLayer } from "@repo/accounts/runtime";
import { dataLayer } from "@repo/data/runtime";
import { emailServiceLayer } from "@repo/email/runtime";
import { filesLayer } from "@repo/files/runtime";
import { attentionLayer, SiteLayer } from "@repo/kernel";
import {
  Bucket,
  Database,
  Events,
  Jobs,
  Limits,
  Modules,
  Settings,
  Site,
  type SiteStorage,
  Studio,
  WorkersAi,
} from "@repo/module/runtime";
import { Books } from "@repo/payments";
import { afterDeletingLayer, paymentsLayer } from "@repo/payments/runtime";
import {
  cloudflareMeaning,
  followChanges,
  SearchIndex,
  searchLayer,
  wordsOnly,
} from "@repo/search/runtime";
import { followProducts, orderGoods, shopLayer } from "@repo/shop/runtime";
import { staffAddressesServiceLayer, staffLayer } from "@repo/staff/runtime";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Scheduler from "effect/Scheduler";

import { Bindings, type Bound, settingValues } from "./bindings.ts";
import { Releases } from "./calling.ts";
import { delivery } from "./delivery.ts";
import { modules } from "./modules.ts";
import { printer } from "./printer.ts";
import { providers } from "./providers.ts";
import { simulatedQueue } from "./simulation/queue.ts";
import { online, wholeErrors } from "./watching.ts";

const kernelOf = (bound: Bound, storage: SiteStorage) =>
  Layer.mergeAll(
    Layer.succeed(Bindings, bound),
    Layer.sync(Releases, () => new Map()),
    Modules.layer(modules, { areAll: true }),
    Limits.layer(Redacted.make(bound.PAKSHI_KEY)),
    Settings.layer(settingValues(bound)),
    Site.layer({
      send: (request) => bound.SITE.fetch(request),
      secret: bound.PAKSHI_SECRET,
      address: bound.SITE_ADDRESS,
    }),
    Studio.layer(bound.STUDIO_ADDRESS),
    Events.layer.pipe(Layer.provideMerge(Jobs.layer(bound.JOBS ?? simulatedQueue(storage)))),
    FetchHttpClient.layer,
    Layer.succeed(Bucket, bound.FILES),
    printer(bound),
    Layer.succeed(
      WorkersAi,
      bound.AI
        ? {
            ai: bound.AI,
            hoursHeardADay:
              bound.HOURS_HEARD_A_DAY === undefined ? null : Number(bound.HOURS_HEARD_A_DAY),
          }
        : null,
    ),
    // One object answers many requests, and work for one must never wait in the queue of another.
    Layer.succeed(Scheduler.Scheduler, new Scheduler.MixedScheduler("sync")),
    bound.SIMULATED ? wholeErrors : online,
  ).pipe(Layer.provideMerge(Database.layer(storage)));

/**
 * The handlers of all modules, with the services that they use. What is lower knows nothing above.
 * The site's object builds it once, when it starts.
 */
export const servicesOf = (bound: Bound, storage: SiteStorage) => {
  const { AI, FILES, SIMULATED, VECTORS } = bound;
  const key = Redacted.make(bound.PAKSHI_KEY);
  return Layer.mergeAll(
    SiteLayer,
    rateLimitLayer,
    staffLayer({ storage, secret: key }),
    Auth.layer({ storage, secret: key }),
    paymentsLayer,
    shopLayer,
    searchLayer,
    attentionLayer(modules),
  ).pipe(
    Layer.provideMerge(Layer.mergeAll(accessServiceLayer, dataLayer)),
    Layer.provideMerge(
      Layer.mergeAll(afterDeletingLayer, orderGoods, Books.layer, providers(Boolean(SIMULATED))),
    ),
    Layer.provideMerge(followProducts),
    Layer.provideMerge(
      followChanges.pipe(
        Layer.provideMerge(
          SearchIndex.layer(AI && VECTORS ? cloudflareMeaning(AI, VECTORS) : wordsOnly),
        ),
      ),
    ),
    Layer.provideMerge(signedInLayer),
    Layer.provideMerge(
      Layer.mergeAll(emailServiceLayer, filesLayer({ bucket: FILES, secret: key })),
    ),
    Layer.provideMerge(Layer.mergeAll(delivery(bound), staffAddressesServiceLayer)),
    Layer.provideMerge(kernelOf(bound, storage)),
  );
};

export type Services = Layer.Success<ReturnType<typeof servicesOf>>;
