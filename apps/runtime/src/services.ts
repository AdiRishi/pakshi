import { Access } from "@repo/access";
import { accessLayer } from "@repo/access/runtime";
import {
  AccountDeletion,
  AccountSections,
  accountsLayer,
  GuestMoves,
  signedInLayer,
} from "@repo/accounts/runtime";
import { orRefuse, Records } from "@repo/data";
import { dataLayer } from "@repo/data/runtime";
import { emailLayer } from "@repo/email/runtime";
import { filesLayer } from "@repo/files/runtime";
import { attentionLayer, SiteLayer, waitForExport } from "@repo/kernel";
import { Database, Events, Jobs, Limits, Settings, Site, Studio } from "@repo/module/runtime";
import { Books, type PaymentsServices } from "@repo/payments";
import {
  accountHooks as paymentHooks,
  afterDeletingLayer,
  paymentsLayer,
} from "@repo/payments/runtime";
import {
  cloudflareMeaning,
  followChanges,
  SearchIndex,
  searchLayer,
  wordsOnly,
} from "@repo/search/runtime";
import {
  accountHooks as shopHooks,
  followProducts,
  orderGoods,
  shopLayer,
} from "@repo/shop/runtime";
import { staffAddressesServiceLayer, staffLayer } from "@repo/staff/runtime";
import { cloudflareListening, Listening, transcriptsLayer } from "@repo/transcripts/runtime";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Scheduler from "effect/Scheduler";
import * as Scope from "effect/Scope";

import { bindings, settingValues } from "./bindings.ts";
import { delivery } from "./delivery.ts";
import { modules } from "./modules.ts";
import { providers } from "./providers.ts";
import { simulatedQueue } from "./simulation/queue.ts";

const {
  AI,
  FILES,
  HOURS_HEARD_A_DAY,
  IMAGES,
  JOBS,
  SEARCH,
  SIMULATED,
  SITE,
  SITE_ADDRESS,
  VECTORS,
} = bindings;
const { PAKSHI_KEY, PAKSHI_SECRET, STUDIO_ADDRESS } = bindings;
const DB = waitForExport(bindings.DB);
const key = Redacted.make(PAKSHI_KEY);

const kernel = Layer.mergeAll(
  Limits.layer(key),
  Settings.layer(settingValues),
  Site.layer({
    send: (request) => SITE.fetch(request),
    secret: PAKSHI_SECRET,
    address: SITE_ADDRESS,
  }),
  Studio.layer(STUDIO_ADDRESS),
  Events.layer.pipe(Layer.provideMerge(Jobs.layer(JOBS ?? simulatedQueue(DB)))),
  FetchHttpClient.layer,
  // One isolate answers many requests, and work for one must never wait in the queue of another.
  Layer.succeed(Scheduler.Scheduler, new Scheduler.MixedScheduler("sync")),
).pipe(Layer.provideMerge(Database.layer(DB)));

/** What the modules do when somebody signs in, looks at their account or deletes it. */
const accountHooks = Layer.mergeAll(
  Layer.effect(
    GuestMoves,
    Effect.map(Effect.context<PaymentsServices>(), (context) => ({
      move: Effect.fnUntraced(function* (guest, account) {
        const payments = yield* paymentHooks.move(guest, account);
        return [...payments, ...(yield* shopHooks.move(guest, account))];
      }, Effect.provideContext(context)),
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
        orRefuse,
        prepare: Effect.fnUntraced(function* (accountId) {
          // Subscriptions end first, or the deletion of their records would end them another way.
          const payments = yield* paymentHooks
            .deleted(accountId)
            .pipe(Effect.provideContext(context));
          const records = yield* deleteAllOf(accountId).pipe(
            // Only the batch can be refused, so one from here is a mistake in the data module.
            Effect.catchTag("Refusal", Effect.die),
          );
          const cart = yield* shopHooks.deleted(accountId).pipe(Effect.provideContext(context));
          return [...payments, ...records, ...cart, ...forget(accountId)];
        }),
      });
    }),
  ),
);

/** Only a site that has a search has the parts for it. */
const searchIndex = SEARCH
  ? SearchIndex.layer(SEARCH, AI && VECTORS ? cloudflareMeaning(AI, VECTORS) : wordsOnly)
  : SearchIndex.none;

const listening = AI
  ? Listening.layer({
      listen: cloudflareListening(AI),
      hoursADay: HOURS_HEARD_A_DAY === undefined ? null : Number(HOURS_HEARD_A_DAY),
    })
  : Listening.none;

/** The handlers of all modules, with the services that they use. What is lower knows nothing above. */
const services = Layer.mergeAll(
  SiteLayer,
  staffLayer({ db: DB, secret: key }),
  accountsLayer,
  paymentsLayer,
  shopLayer,
  searchLayer,
  transcriptsLayer.pipe(Layer.provide(listening)),
  attentionLayer(modules),
).pipe(
  Layer.provideMerge(accountHooks),
  Layer.provideMerge(Layer.mergeAll(accessLayer, dataLayer)),
  Layer.provideMerge(
    Layer.mergeAll(afterDeletingLayer, orderGoods, Books.layer, providers(Boolean(SIMULATED))),
  ),
  Layer.provideMerge(followProducts),
  Layer.provideMerge(followChanges.pipe(Layer.provideMerge(searchIndex))),
  Layer.provideMerge(signedInLayer),
  Layer.provideMerge(
    Layer.mergeAll(emailLayer, filesLayer({ bucket: FILES, images: IMAGES, secret: key })),
  ),
  Layer.provideMerge(Layer.mergeAll(delivery, staffAddressesServiceLayer)),
  Layer.provideMerge(kernel),
);

export type Services = Layer.Success<typeof services>;

/**
 * Built once for each isolate, before the first request. It does no I/O, which a Worker only allows
 * during a request.
 */
export const context = Effect.runSync(Layer.buildWithScope(services, Scope.makeUnsafe()));
