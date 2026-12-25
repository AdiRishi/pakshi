import type { MessageBatch } from "@cloudflare/workers-types";
import type { JobMessage } from "@repo/runtime/host";
import { WorkerEntrypoint } from "cloudflare:workers";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";

import { runBatch, runClock } from "./background.ts";
import { bindings, type Bindings } from "./bindings.ts";
import { Host } from "./calling.ts";
import { deployRoutes } from "./routes/deploy.ts";
import { simulationRoutes } from "./routes/simulation.ts";
import { siteRoutes } from "./routes/site.ts";
import { context, type Services } from "./services.ts";

const shared = Layer.succeedContext(context);
// Cloudflare logs every request itself.
const options = { disableLogger: true };
// Two routers, so that what only the site may ask can't be reached from the Runtime's own address.
const forSite = HttpRouter.toWebHandler(siteRoutes.pipe(Layer.provideMerge(shared)), options);
const forEveryone = HttpRouter.toWebHandler(
  (bindings.SIMULATED ? Layer.mergeAll(deployRoutes, simulationRoutes) : deployRoutes).pipe(
    Layer.provideMerge(shared),
  ),
  options,
);

/** What the site's binding reaches. Its `props` name the release that the site was built as. */
export class SiteApi extends WorkerEntrypoint<Bindings, { readonly release?: number }> {
  override fetch(request: Request) {
    const host = { context: this.ctx, release: this.ctx.props.release ?? null };
    return forSite.handler(request, Context.make(Host, host));
  }
}

/** The Runtime's own address, where staff work and a deployment reaches it. */
export default class Runtime extends WorkerEntrypoint<Bindings> {
  #host() {
    return Context.make(Host, { context: this.ctx, release: null });
  }

  #run<E>(work: Effect.Effect<void, E, Services | Host>) {
    return Effect.runPromiseWith(Context.merge(context, this.#host()))(work);
  }

  override fetch(request: Request) {
    return forEveryone.handler(request, this.#host());
  }

  override queue(batch: MessageBatch<JobMessage>) {
    return this.#run(runBatch(batch));
  }

  override scheduled() {
    return this.#run(runClock);
  }
}
