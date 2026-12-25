import type { MessageBatch } from "@cloudflare/workers-types";
import { accountPages } from "@repo/accounts/runtime";
import { formRoutes, previewRoutes, sitemapRoutes } from "@repo/data";
import { fileRoutes } from "@repo/files/runtime";
import { pretendRoutes } from "@repo/payments/pretend";
import { noticeRoute, paymentRoutes } from "@repo/payments/runtime";
import { Call } from "@repo/runtime";
import type { JobMessage } from "@repo/runtime/host";
import { checkoutRoutes } from "@repo/shop/runtime";
import { readStaff } from "@repo/staff/runtime";
import { WorkerEntrypoint } from "cloudflare:workers";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import { runBatch, runClock } from "./background.ts";
import { bindings, type Bindings } from "./bindings.ts";
import { calling, Host } from "./calling.ts";
import { backupRoutes } from "./routes/backup.ts";
import { deployRoutes } from "./routes/deploy.ts";
import { importRoutes } from "./routes/importing.ts";
import { releaseRoute } from "./routes/release.ts";
import { simulationRoutes } from "./routes/simulation.ts";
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
// Three routers, so that nobody reaches from one address what belongs to another.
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
);
const pages = HttpRouter.toWebHandler(
  (bindings.SIMULATED ? Layer.mergeAll(visitorRoutes, pretendRoutes) : visitorRoutes).pipe(
    Layer.provideMerge(base),
  ),
  options,
);
const always = Layer.mergeAll(deployRoutes, importRoutes, backupRoutes, staffRoutes, studioRoutes);
const own = HttpRouter.toWebHandler(
  (bindings.SIMULATED ? Layer.mergeAll(always, simulationRoutes) : always).pipe(
    Layer.provideMerge(base),
  ),
  options,
);

/** Answers with a page or a file, for the visitor or the member of staff in `Call`. */
const showPage = Effect.fnUntraced(function* (request: Request, host: Context.Context<Host>) {
  const context = Context.add(host, Call, yield* Call).pipe(
    // The router starts anew, and a test may have moved the time.
    Context.add(Clock.Clock, yield* Clock.Clock),
  );
  return yield* Effect.promise(() => pages.handler(request, context));
});

/** Studio shows the site's photos and documents, under the same paths as the site does. */
const showFileToStaff = Effect.fnUntraced(function* (
  request: Request,
  host: Context.Context<Host>,
) {
  const staff = yield* readStaff(request);
  if (!staff) return new Response("Not found", { status: 404 });
  return yield* calling({ staff }, showPage(request, host));
});

/**
 * What the site's binding reaches: the calls of its code, and everything under `/pakshi/` that a
 * visitor asks for. Its `props` name the release that the site was built as.
 */
export class SiteApi extends WorkerEntrypoint<Bindings, { readonly release?: number }> {
  override fetch(request: Request) {
    const host = Context.make(Host, {
      context: this.ctx,
      release: this.ctx.props.release ?? null,
    });
    if (new URL(request.url).pathname === "/call") return calls.handler(request, host);
    return Effect.runPromiseWith(Context.merge(context, host))(
      calling({ visitor: readVisitor(request) }, showPage(request, host)),
    );
  }
}

/** The Runtime's own address, where staff work and a deployment reaches it. */
export default class Runtime extends WorkerEntrypoint<Bindings> {
  #host() {
    return Context.make(Host, { context: this.ctx, release: null });
  }

  #run<A, E>(work: Effect.Effect<A, E, Services | Host>) {
    return Effect.runPromiseWith(Context.merge(context, this.#host()))(work);
  }

  override fetch(request: Request) {
    if (new URL(request.url).pathname.startsWith("/pakshi/files/"))
      return this.#run(showFileToStaff(request, this.#host()));
    return own.handler(request, this.#host());
  }

  override queue(batch: MessageBatch<JobMessage>) {
    return this.#run(runBatch(batch));
  }

  override scheduled() {
    return this.#run(runClock);
  }
}
