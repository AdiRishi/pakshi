import type { MessageBatch } from "@cloudflare/workers-types";
import { fileRoutes } from "@repo/files/runtime";
import { Call } from "@repo/runtime";
import type { JobMessage } from "@repo/runtime/host";
import { WorkerEntrypoint } from "cloudflare:workers";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";

import { runBatch, runClock } from "./background.ts";
import { bindings, type Bindings } from "./bindings.ts";
import { calling, Host } from "./calling.ts";
import { deployRoutes } from "./routes/deploy.ts";
import { releaseRoute } from "./routes/release.ts";
import { simulationRoutes } from "./routes/simulation.ts";
import { siteRoutes } from "./routes/site.ts";
import { context, type Services } from "./services.ts";
import { readVisitor } from "./visitor.ts";

const shared = Layer.succeedContext(context);
// Cloudflare logs every request itself.
const options = { disableLogger: true };
// Three routers, so that nobody reaches from one address what belongs to another.
const calls = HttpRouter.toWebHandler(siteRoutes.pipe(Layer.provideMerge(shared)), options);
const pages = HttpRouter.toWebHandler(
  Layer.mergeAll(fileRoutes, releaseRoute).pipe(Layer.provideMerge(shared)),
  options,
);
const own = HttpRouter.toWebHandler(
  (bindings.SIMULATED ? Layer.mergeAll(deployRoutes, simulationRoutes) : deployRoutes).pipe(
    Layer.provideMerge(shared),
  ),
  options,
);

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
    const answer = Effect.flatMap(Call, (call) =>
      Effect.promise(() => pages.handler(request, Context.add(host, Call, call))),
    );
    return Effect.runPromiseWith(Context.merge(context, host))(
      calling({ visitor: readVisitor(request.headers) }, answer),
    );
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
    return own.handler(request, this.#host());
  }

  override queue(batch: MessageBatch<JobMessage>) {
    return this.#run(runBatch(batch));
  }

  override scheduled() {
    return this.#run(runClock);
  }
}
