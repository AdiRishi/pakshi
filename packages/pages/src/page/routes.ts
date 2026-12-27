import { requestingPage } from "@repo/definition/wire";
import { type Call, log } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import type * as HttpServerRequest from "effect/http/HttpServerRequest";
import type * as HttpServerResponse from "effect/http/HttpServerResponse";

import { html } from "../html.ts";
import { forVisitors } from "../texts/index.ts";
import { show } from "./answers.ts";
import { readVisit, type Visit } from "./visit.ts";

type Answer<Services, RequestCall> = Effect.Effect<
  HttpServerResponse.HttpServerResponse,
  never,
  Services | Call | RequestCall | HttpServerRequest.HttpServerRequest
>;

/** One address of Pakshi's own pages. */
export interface PageRoute<Services, RequestCall = never> {
  readonly method: "GET" | "POST";
  readonly path: `/pakshi/${string}`;
  readonly answer: (visit: Visit, form: FormData) => Answer<Services, RequestCall>;
}

const explain = (visit: Visit, status: number, title: string, why: string) =>
  show(visit, {
    title,
    status,
    body: html`<p class="lead">${why}</p>`,
  });

const serve = <Services, RequestCall>({ method, path, answer }: PageRoute<Services, RequestCall>) =>
  Effect.gen(function* () {
    const { visit, request } = yield* readVisit;
    const say = forVisitors.in(visit.language);
    const work = Effect.gen(function* () {
      if (method === "GET") return yield* answer(visit, new FormData());
      const form =
        requestingPage(request) === "own"
          ? yield* Effect.promise(async () => request.formData().catch(() => null))
          : null;
      if (!form) return yield* explain(visit, 403, say("elsewhere"), say("elsewhereWhy"));
      return yield* answer(visit, form);
    });
    return yield* work.pipe(
      Effect.catchCause((cause) =>
        Effect.andThen(
          log.error("A page failed", cause),
          explain(visit, 500, say("failed"), say("failedWhy")),
        ),
      ),
    );
  }).pipe(Effect.withSpan(path));

/**
 * Serves pages. A form that another site sends never arrives at its route, and nothing is ever kept
 * by a browser or by Cloudflare.
 */
export const pageRoutes = <Services, RequestCall = never>(
  routes: readonly PageRoute<Services, NoInfer<RequestCall>>[],
) =>
  HttpRouter.use(
    Effect.fnUntraced(function* (router) {
      const services = yield* Effect.context<Exclude<Services, RequestCall>>();
      for (const route of routes)
        yield* router.add(
          route.method,
          route.path,
          serve(route).pipe(Effect.provideContext(services)),
        );
    }),
  );
