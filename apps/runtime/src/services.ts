import { accessServiceLayer } from "@repo/access/runtime";
import { Auth, signedInLayer } from "@repo/accounts/runtime";
import { Collections } from "@repo/data";
import { emailServiceLayer } from "@repo/email/runtime";
import { filesLayer } from "@repo/files/runtime";
import { AddedModules } from "@repo/kernel";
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
  CodesADay,
  WorkersAi,
} from "@repo/module/runtime";
import { Books } from "@repo/payments";
import { cloudflareMeaning, SearchIndex, wordsOnly } from "@repo/search/runtime";
import { couriersThroughSite, shopLayer } from "@repo/shop/runtime";
import { staffAddressesServiceLayer, staffLayer } from "@repo/staff/runtime";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Scheduler from "effect/Scheduler";

import added from "./added-modules.js";
import { Bindings, type Bound, settingValues } from "./bindings.ts";
import { Releases } from "./calling.ts";
import { delivery } from "./delivery.ts";
import { localTools } from "./local.ts";
import { jobVersions, modules } from "./modules.ts";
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

const kernelOf = ({ bound, storage, key, begin }: Options, local: ReturnType<typeof localTools>) =>
  Layer.mergeAll(
    Layer.succeed(Bindings, bound),
    Layer.sync(Releases, () => new Map()),
    Modules.layer(local ? [...modules, local.simulation] : modules, { areAll: true }),
    AddedModules.layer(added, { storage, address: bound.SITE_ADDRESS }),
    Limits.layer(key),
    Settings.layer(settingValues(bound)),
    Site.layer({
      ...(added.studioPages && { studioPages: added.studioPages }),
      send: (request) => bound.SITE.fetch(request),
      address: bound.SITE_ADDRESS,
    }),
    Studio.layer(bound.STUDIO_ADDRESS),
    Events.layer.pipe(
      Layer.provideMerge(
        // A test and a developer's computer do the jobs themselves.
        Jobs.layer({
          versions: jobVersions,
          secret: deriveKey(key, "jobs"),
          begin: local ? null : begin,
        }),
      ),
    ),
    FetchHttpClient.layer,
    Layer.succeed(Bucket, bound.FILES),
    local?.pretendPrinter ?? printer(bound),
    Layer.succeed(CodesADay, {
      most: bound.CODES_A_DAY === undefined ? null : Number(bound.CODES_A_DAY),
    }),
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
    local ? wholeErrors : online,
  ).pipe(Layer.provideMerge(Database.layer(storage)));

/**
 * The handlers of all modules, with the services that they use. What is lower knows nothing above.
 * The site's object builds it once, when it starts.
 */
export const servicesOf = (options: Options) => {
  const { bound, storage, key } = options;
  const { AI, FILES, VECTORS } = bound;
  const local = localTools(bound);
  return Layer.mergeAll(staffLayer({ storage, secret: key }), shopLayer).pipe(
    Layer.provideMerge(Layer.mergeAll(accessServiceLayer, Collections.layer)),
    Layer.provideMerge(
      Layer.mergeAll(
        Books.layer,
        local?.pretendProviders ?? providers,
        local?.pretendCouriers ?? couriersThroughSite,
      ),
    ),
    Layer.provideMerge(
      SearchIndex.layer(AI && VECTORS ? cloudflareMeaning(AI, VECTORS) : wordsOnly),
    ),
    Layer.provideMerge(Layer.merge(signedInLayer, Auth.layer({ storage, secret: key }))),
    Layer.provideMerge(
      Layer.mergeAll(emailServiceLayer, filesLayer({ bucket: FILES, secret: key })),
    ),
    Layer.provideMerge(
      Layer.mergeAll(local?.simulatedDelivery ?? delivery(bound), staffAddressesServiceLayer),
    ),
    Layer.provideMerge(kernelOf(options, local)),
  );
};

export type Services = Layer.Success<ReturnType<typeof servicesOf>>;
