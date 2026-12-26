import type { MessageBatch } from "@cloudflare/workers-types";
import { accountPages } from "@repo/accounts/runtime";
import { formRoutes, onlyPreviewRoute, previewRoutes, sitemapRoutes } from "@repo/data/runtime";
import { onlyPreviewPath } from "@repo/definition/wire";
import { fileRoutes } from "@repo/files/runtime";
import type { JobMessage } from "@repo/module/host";
import { asStaff, Call } from "@repo/module/runtime";
import { pretendRoutes } from "@repo/payments/pretend";
import { noticeRoute, paymentRoutes } from "@repo/payments/runtime";
import { checkoutRoutes } from "@repo/shop/runtime";
import { readStaff } from "@repo/staff/runtime";
import { WorkerEntrypoint } from "cloudflare:workers";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import { runBatch, runClock } from "./background.ts";
import { bindings, type Bindings } from "./bindings.ts";
import { calling, Host } from "./calling.ts";
import { addressRoute, studioAddressRoute } from "./routes/addresses.ts";
import { deploymentRoutes, simulationRoutes } from "./routes/deployer.ts";
import { emailRoutes } from "./routes/emails.ts";
import { platformRoutes } from "./routes/platform.ts";
import { releaseRoute } from "./routes/release.ts";
import { siteRoutes } from "./routes/site.ts";
import { staffRoutes } from "./routes/staff.ts";
import { studioRoutes } from "./routes/studio.ts";
import { context, type Services } from "./services.ts";
import { readVisitor } from "./visitor.ts";

const shared = Layer.succeedContext(context);
// Cloudflare logs every request itself, but not why one failed.
const options = { disableLogger: true };
const isRouteNotFound = Schema.is(
  Schema.Struct({ reason: Schema.TaggedStruct("RouteNotFound", {}) }),
);
const logFailures = HttpRouter.middleware(
  Effect.tapCause((cause) =>
    // Anybody can ask for an address that doesn't exist.
    isRouteNotFound(Cause.squash(cause)) ? Effect.void : Effect.logError("A request failed", cause),
  ),
  { global: true },
);
const base = Layer.mergeAll(shared, logFailures);
// One router for each door, so that nobody reaches through one what belongs to another.
const calls = HttpRouter.toWebHandler(siteRoutes.pipe(Layer.provideMerge(base)), options);
const visitorRoutes = Layer.mergeAll(
  fileRoutes,
  formRoutes,
  previewRoutes,
  releaseRoute,
  sitemapRoutes,
  accountPages,
  paymentRoutes,
  checkoutRoutes,
  noticeRoute,
  addressRoute,
);
const pages = HttpRouter.toWebHandler(
  (bindings.SIMULATED
    ? Layer.mergeAll(visitorRoutes, pretendRoutes, emailRoutes)
    : visitorRoutes
  ).pipe(Layer.provideMerge(base)),
  options,
);
/** All that a build needs to look as it should. Nothing here changes anything. */
const previewed = HttpRouter.toWebHandler(
  Layer.mergeAll(
    fileRoutes,
    formRoutes,
    addressRoute,
    releaseRoute,
    onlyPreviewRoute,
    HttpRouter.add("*", "/*", HttpServerResponse.redirect(onlyPreviewPath, { status: 303 })),
  ).pipe(Layer.provideMerge(base)),
  options,
);
const platform = HttpRouter.toWebHandler(platformRoutes.pipe(Layer.provideMerge(base)), options);
const always = Layer.mergeAll(deploymentRoutes, staffRoutes, studioRoutes, studioAddressRoute);
const own = HttpRouter.toWebHandler(
  (bindings.SIMULATED ? Layer.mergeAll(always, simulationRoutes) : always).pipe(
    Layer.provideMerge(base),
  ),
  options,
);

/** Answers with a page or a file, for the visitor or the member of staff in `Call`. */
const showPage = Effect.fnUntraced(function* (
  request: Request,
  host: Context.Context<Host>,
  routes: typeof pages = pages,
) {
  const context = Context.add(host, Call, yield* Call).pipe(
    // The router starts anew, and a test may have moved the time.
    Context.add(Clock.Clock, yield* Clock.Clock),
  );
  return yield* Effect.promise(() => routes.handler(request, context));
});

/** Studio shows the site's photos and documents, under the same paths as the site does. */
const showFileToStaff = Effect.fnUntraced(function* (
  request: Request,
  host: Context.Context<Host>,
) {
  const staff = yield* readStaff(request);
  if (!staff) return new Response("Not found", { status: 404 });
  return yield* showPage(request, host).pipe(
    Effect.provideService(Call, { ...(yield* Call), ...asStaff(staff) }),
  );
});

/**
 * Who asks. Cloudflare only lets the one who deploys a binding set its `props`, so nobody gets
 * through a door from outside.
 */
type Door =
  | {
      /** The calls of the site's code, and everything under `/pakshi/` that a visitor asks for. */
      readonly door: "site";
      /** The release that the site was built as. Local development has none, and gets the live one. */
      readonly release?: number;
    }
  | {
      /** The same for a build that visitors don't get. It has their data, and changes nothing. */
      readonly door: "preview";
      readonly release: number;
    }
  /** Pakshi Cloud, which has one queue and one clock for all projects. */
  | { readonly door: "platform" }
  /** The Runtime's own address, where staff work and a deployment reaches it. */
  | { readonly door?: undefined };

export default class Runtime extends WorkerEntrypoint<Bindings, Door> {
  #host(release: number | null = null, onlyReads = false) {
    return Context.make(Host, { context: this.ctx, release, onlyReads });
  }

  #run<A, E>(work: Effect.Effect<A, E, Services | Host>, host = this.#host()) {
    return Effect.runPromiseWith(Context.merge(context, host))(work);
  }

  override fetch(request: Request) {
    const { props } = this.ctx;
    const { pathname } = new URL(request.url);
    if (props.door === "site" || props.door === "preview") {
      const onlyReads = props.door === "preview";
      const host = this.#host(props.release, onlyReads);
      if (pathname === "/call") return calls.handler(request, host);
      const page = showPage(request, host, onlyReads ? previewed : pages);
      return this.#run(calling({ actor: "visitor", visitor: readVisitor(request) }, page), host);
    }
    if (props.door === "platform") return platform.handler(request, this.#host());
    if (pathname.startsWith("/pakshi/files/"))
      return this.#run(calling({ actor: "visitor" }, showFileToStaff(request, this.#host())));
    return own.handler(request, this.#host());
  }

  override queue(batch: MessageBatch<JobMessage>) {
    return this.#run(runBatch(batch));
  }

  override scheduled() {
    return this.#run(runClock);
  }
}
