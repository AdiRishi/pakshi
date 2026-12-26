import { accessServiceLayer } from "@repo/access/runtime";
import { Auth, rateLimitLayer, signedInLayer } from "@repo/accounts/runtime";
import { dataLayer } from "@repo/data/runtime";
import { emailServiceLayer } from "@repo/email/runtime";
import { filesLayer } from "@repo/files/runtime";
import { attentionLayer, SiteLayer } from "@repo/kernel";
import {
  deriveKey,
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
import { online, wholeErrors } from "./watching.ts";

interface Options {
  readonly bound: Bound;
  readonly storage: SiteStorage;
  /** The one that the site signs with. */
  readonly key: Redacted.Redacted;
  /** Starts the jobs that are due now. */
  readonly begin: () => void;
}

const kernelOf = ({ bound, storage, key, begin }: Options) =>
  Layer.mergeAll(
    Layer.succeed(Bindings, bound),
    Layer.sync(Releases, () => new Map()),
    Modules.layer(modules, { areAll: true }),
    Limits.layer(key),
    Settings.layer(settingValues(bound)),
    Site.layer({
      send: (request) => bound.SITE.fetch(request),
      address: bound.SITE_ADDRESS,
    }),
    Studio.layer(bound.STUDIO_ADDRESS),
    Events.layer.pipe(
      Layer.provideMerge(
        // A test and a developer's computer do the jobs themselves.
        Jobs.layer({ secret: deriveKey(key, "jobs"), begin: bound.SIMULATED ? null : begin }),
      ),
    ),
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
export const servicesOf = (options: Options) => {
  const { bound, storage, key } = options;
  const { AI, FILES, SIMULATED, VECTORS } = bound;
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
    Layer.provideMerge(kernelOf(options)),
  );
};

export type Services = Layer.Success<ReturnType<typeof servicesOf>>;
