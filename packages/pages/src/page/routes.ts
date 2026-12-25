import { Call } from "@repo/runtime";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import type * as HttpServerRequest from "effect/http/HttpServerRequest";
import type * as HttpServerResponse from "effect/http/HttpServerResponse";

import { Colours } from "../colours/colours.ts";
import { html } from "../html.ts";
import { show } from "./answers.ts";
import { isFromThisSite, readVisit, type Visit } from "./visit.ts";

type Answer<Services> = Effect.Effect<
  HttpServerResponse.HttpServerResponse,
  never,
  Services | Colours | Call | HttpServerRequest.HttpServerRequest
>;

/** One address of Pakshi's own pages. */
export interface PageRoute<Services> {
  readonly method: "GET" | "POST";
  readonly path: `/pakshi/${string}`;
  readonly answer: (visit: Visit, form: FormData) => Answer<Services>;
}

const words = {
  en: {
    elsewhere: "This form can't be used here",
    elsewhereWhy:
      "It was sent from another website, or your browser hides where it came from. Open the page on this website and try again.",
    failed: "This didn't work",
    failedWhy: "The fault is ours. Please try again in a few minutes.",
  },
  fr: {
    elsewhere: "Ce formulaire ne peut pas être utilisé ici",
    elsewhereWhy:
      "Il a été envoyé depuis un autre site, ou votre navigateur cache sa provenance. Ouvrez la page sur ce site et réessayez.",
    failed: "Cela n'a pas fonctionné",
    failedWhy: "L'erreur vient de nous. Réessayez dans quelques minutes.",
  },
};

const explain = (visit: Visit, status: number, title: string, why: string) =>
  show(visit, {
    title,
    status,
    body: html`<h1>${title}</h1>
      <p class="lead">${why}</p>`,
  });

const serve = <Services>({ method, path, answer }: PageRoute<Services>) =>
  Effect.gen(function* () {
    const { visit, request } = yield* readVisit;
    const say = words[visit.language.texts];
    const work = Effect.gen(function* () {
      if (method === "GET") return yield* answer(visit, new FormData());
      const form = isFromThisSite(visit)
        ? yield* Effect.promise(async () => request.formData().catch(() => null))
        : null;
      if (!form) return yield* explain(visit, 403, say.elsewhere, say.elsewhereWhy);
      return yield* answer(visit, form);
    });
    return yield* work.pipe(
      Effect.catchCause((cause) =>
        Effect.andThen(
          Effect.logError("A page failed", cause),
          explain(visit, 500, say.failed, say.failedWhy),
        ),
      ),
    );
  }).pipe(Effect.annotateLogs({ page: path }), Effect.withSpan(`${method} ${path}`));

/**
 * Serves pages. A form that another site sends never arrives at its route, and nothing is ever kept
 * by a browser or by Cloudflare.
 */
export const pageRoutes = <Services>(routes: readonly PageRoute<Services>[]) =>
  HttpRouter.use(
    Effect.fnUntraced(function* (router) {
      const services = yield* Effect.context<Services | Colours>();
      for (const route of routes)
        yield* router.add(
          route.method,
          route.path,
          serve(route).pipe(Effect.provideContext(services)),
        );
    }),
  );
