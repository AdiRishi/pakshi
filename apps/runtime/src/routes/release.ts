import { whichReleasePath } from "@repo/definition/hosting";
import { Call } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

import { refuseMissing } from "../missing-module.ts";

/**
 * Says which release answers at the site's address. It goes through the site and its binding, so a
 * deployment tests both with it. An older release can need a module that the site no longer adds, and
 * is refused here, before visitors get it.
 */
export const releaseRoute = HttpRouter.add(
  "GET",
  whichReleasePath,
  Effect.map(Call, ({ release }) => {
    const missing = refuseMissing(release.definition);
    return HttpServerResponse.jsonUnsafe(
      missing
        ? {
            refused: [missing.message, missing.fix].filter(Boolean).join(" "),
            release: release.number,
          }
        : { release: release.number },
      { status: missing ? 422 : 200, headers: { "Cache-Control": "no-store" } },
    );
  }),
);
