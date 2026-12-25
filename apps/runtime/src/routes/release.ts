import { Call } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

/**
 * Says which release answers at the site's address. It goes through the site and its binding, so a
 * deployment tests both with it.
 */
export const releaseRoute = HttpRouter.add(
  "GET",
  "/pakshi/release",
  Effect.map(Call, ({ release }) =>
    HttpServerResponse.jsonUnsafe(
      { release: release.number },
      { headers: { "Cache-Control": "no-store" } },
    ),
  ),
);
