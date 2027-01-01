import { accessServiceLayer } from "@repo/access/runtime";
import { CurrentAccount } from "@repo/accounts";
import { Auth, signedInLayer } from "@repo/accounts/runtime";
import { Collections } from "@repo/data";
import { AudienceSelections } from "@repo/data/runtime";
import { emailServiceLayer, simulatedDelivery } from "@repo/email/runtime";
import { filesLayer } from "@repo/files/runtime";
import { pretendPrinter } from "@repo/invoices/runtime";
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
  Turnstile,
  WorkersAi,
} from "@repo/module/runtime";
import { recordRequest } from "@repo/module/usage";
import { Books } from "@repo/payments";
import { SearchIndex } from "@repo/search/runtime";
import { couriersThroughSite, pretendCouriers, shopLayer } from "@repo/shop/runtime";
import { staffAddressesServiceLayer, staffLayer } from "@repo/staff/runtime";
import { analyticsLayer, liveVisits, simulatedVisits } from "@repo/visits/runtime";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Scheduler from "effect/Scheduler";

import added from "./added-modules.js";
import { audioUsage } from "./audio-usage.ts";
import { isStandalone, modeOf, Bindings, type Bound, settingValues } from "./bindings.ts";
import { delivery } from "./delivery.ts";
import { jobVersions, modulesFor } from "./modules.ts";
import { printer } from "./printer.ts";
import { providers } from "./providers.ts";
import { Releases } from "./release-access.ts";
import { pretendProviders, previewSite } from "./simulation/index.ts";
import { fileAccounting } from "./storage-usage.ts";
import { verifier } from "./turnstile.ts";
import { meteredVisits } from "./visits-usage.ts";
import { online, wholeErrors } from "./watching.ts";

interface Options {
  readonly bound: Bound;
  readonly storage: SiteStorage;
  /** The one that the site signs with. */
  readonly key: Redacted.Redacted;
  /** Starts the jobs that are due now. */
  readonly begin: () => void;
  readonly waitUntil: (work: Promise<unknown>) => void;
}

const kernelOf = ({ bound, storage, key, begin, waitUntil }: Options) => {
  const mode = modeOf(bound);
  const site = Site.layer({
    ...(added.studioPages && { studioPages: added.studioPages }),
    send: (request) => bound.SITE.fetch(request),
    ...(isStandalone(bound) && {
      workflowAttempt: (restart, at) =>
        recordRequest(restart ? "workflow.restarted" : "workflow.started", storage.sql, at),
    }),
    address: bound.SITE_ADDRESS,
  });
  return Layer.mergeAll(
    Layer.succeed(Bindings, bound),
    Layer.succeed(Turnstile, verifier(bound, storage.sql)),
    AudienceSelections.layer,
    Layer.sync(Releases, () => new Map()),
    Modules.layer(modulesFor(bound), { areAll: true }),
    AddedModules.layer(added, {
      storage,
      address: bound.SITE_ADDRESS,
      preview: mode === "preview",
    }),
    Limits.layer(key),
    Settings.layer(mode === "preview" ? {} : settingValues(bound)),
    mode === "preview" ? Layer.provide(previewSite, site) : site,
    Studio.layer(bound.STUDIO_ADDRESS),
    Events.layer.pipe(
      Layer.provideMerge(
        // A test and a developer's computer do the jobs themselves.
        Jobs.layer({
          versions: jobVersions,
          secret: deriveKey(key, "jobs"),
          begin: mode === "local" ? null : begin,
        }),
      ),
    ),
    FetchHttpClient.layer,
    Layer.succeed(Bucket, bound.FILES),
    mode === "live" ? printer(bound) : pretendPrinter,
    mode === "live"
      ? liveVisits(bound.VISITS_SITE, meteredVisits(bound, storage, waitUntil))
      : simulatedVisits,
    Layer.succeed(CodesADay, {
      most: bound.CODES_A_DAY === undefined ? null : Number(bound.CODES_A_DAY),
    }),
    Layer.succeed(
      WorkersAi,
      mode !== "preview" && bound.AI
        ? {
            ai: bound.AI,
            audio: audioUsage(bound, storage),
          }
        : null,
    ),
    // One object answers many requests, and work for one must never wait in the queue of another.
    Layer.succeed(Scheduler.Scheduler, new Scheduler.MixedScheduler("sync")),
    mode === "local" ? wholeErrors : online,
  ).pipe(Layer.provideMerge(Database.layer(storage)));
};

/**
 * The handlers of all modules, with the services that they use. What is lower knows nothing above.
 * The site's object builds it once, when it starts.
 */
export const servicesOf = (options: Options) => {
  const { bound, storage, key } = options;
  const { AI_SEARCH, FILES } = bound;
  const mode = modeOf(bound);
  return Layer.mergeAll(staffLayer({ storage, secret: key }), shopLayer).pipe(
    Layer.provideMerge(Layer.mergeAll(accessServiceLayer, Collections.layer)),
    Layer.provideMerge(
      Layer.mergeAll(
        Books.layer,
        mode === "live" ? providers : pretendProviders,
        mode === "live" ? couriersThroughSite : pretendCouriers,
      ),
    ),
    Layer.provideMerge(SearchIndex.layer(mode === "live" ? AI_SEARCH : undefined)),
    Layer.provideMerge(
      Layer.unwrap(
        CurrentAccount.useSync(({ query }) => analyticsLayer(deriveKey(key, "analytics"), query)),
      ),
    ),
    Layer.provideMerge(Layer.merge(signedInLayer, Auth.layer({ storage, secret: key }))),
    Layer.provideMerge(
      emailServiceLayer.pipe(
        Layer.provideMerge(
          filesLayer({ bucket: FILES, secret: key, accounting: fileAccounting(bound) }),
        ),
      ),
    ),
    Layer.provideMerge(
      Layer.mergeAll(
        mode === "live" ? delivery(bound, storage.sql) : simulatedDelivery,
        staffAddressesServiceLayer,
      ),
    ),
    Layer.provideMerge(kernelOf(options)),
  );
};

export type Services = Layer.Success<ReturnType<typeof servicesOf>>;
