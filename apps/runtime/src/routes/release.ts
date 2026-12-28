import { checkReleaseData } from "@repo/data/runtime";
import { whichReleasePath } from "@repo/definition/hosting";
import { findRelease, nameRelease } from "@repo/kernel";
import { Call, type Release } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

import { refuseMissing } from "../missing-module.ts";
import { checkPendingWork } from "../pending-work.ts";

const checkCandidate = Effect.fnUntraced(function* (release: Release) {
  const missing = refuseMissing(release.definition);
  if (missing) return missing;
  const live = yield* nameRelease("live").pipe(Effect.catchTag("Refusal", () => Effect.undefined));
  if (live?.number === release.number) return;
  const before = live && (yield* findRelease(live.number));
  return yield* checkPendingWork.pipe(
    Effect.andThen(checkReleaseData(release.definition, before?.definition)),
    Effect.catchTag("Refusal", Effect.succeed),
  );
}, Effect.orDie);

/** Deployments probe the candidate through its site binding before switching visitors to it. */
export const releaseRoute = HttpRouter.add(
  "GET",
  whichReleasePath,
  Effect.gen(function* () {
    const { release } = yield* Call;
    const problem = yield* checkCandidate(release);
    return HttpServerResponse.jsonUnsafe(
      problem
        ? {
            refused: [problem.message, problem.fix].filter(Boolean).join(" "),
            release: release.number,
          }
        : { release: release.number },
      { status: problem ? 422 : 200, headers: { "Cache-Control": "no-store" } },
    );
  }),
);
