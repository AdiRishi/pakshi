import { requestHeaderName } from "@repo/definition/hosting";
import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { isPlain, writeLine } from "./line.ts";
import { problemOf } from "./problem.ts";
import { beginWork, log, note, type Work } from "./work.ts";

/**
 * The ID of a request. Cloudflare gives it one, which its own logs have too, and the site passes on
 * that of its visitor.
 */
export const requestIdOf = ({ headers }: Request) => {
  const given = headers.get("Cf-Ray")?.split("-")[0] ?? headers.get(requestHeaderName);
  return given && isPlain(given) ? given : crypto.randomUUID();
};

interface Asked {
  readonly door: string;
  /** Nobody reads these lines on a developer's own computer. */
  readonly isQuiet: boolean;
}

/** Answers one request and writes its line, also if nobody caught what went wrong. */
export async function answerAndLog(
  request: Request,
  { door, isQuiet }: Asked,
  answer: (work: Work) => Promise<Response>,
) {
  const work = beginWork(requestIdOf(request), { door, method: request.method });
  const began = Date.now();
  const response = await answer(work).catch((error: Error) => {
    if (isQuiet) throw error;
    writeLine("error", {
      what: "A request failed",
      request: work.request,
      ...work.facts,
      ...problemOf(error),
    });
    return new Response("Pakshi could not do this.", { status: 500 });
  });
  const [status, ms] = [response.status, Date.now() - began];
  if (!isQuiet)
    writeLine("info", { what: "Request", request: work.request, ...work.facts, status, ms });
  return response;
}

const isRouteNotFound = Schema.is(
  Schema.Struct({ reason: Schema.TaggedStruct("RouteNotFound", {}) }),
);

const noteRoute = Effect.flatMap(
  Effect.contextWith((context: Context.Context<never>) =>
    Effect.succeed(Context.getOption(context, HttpRouter.RouteContext)),
  ),
  (found) => (Option.isSome(found) ? note({ route: found.value.route.path }) : Effect.void),
);

/** For each router: says which of its routes answered, and why one failed. */
export const logRoutes = HttpRouter.middleware(
  (answer) =>
    answer.pipe(
      Effect.onExit(() => noteRoute),
      Effect.tapCause((cause) =>
        // Anybody can ask for an address that doesn't exist.
        isRouteNotFound(Cause.squash(cause)) ? Effect.void : log.error("A request failed", cause),
      ),
    ),
  { global: true },
);
