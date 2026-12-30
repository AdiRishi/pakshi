import * as Effect from "effect/Effect";

import { Host } from "../calling.ts";
import { probeRelease } from "../releases.ts";

const headers = { "Cache-Control": "no-store" };

/** Deployments probe the candidate through its site binding before switching visitors to it. */
export const releaseRoute = Effect.gen(function* () {
  const { release } = yield* Host;
  return yield* probeRelease(release).pipe(
    Effect.map((number) => Response.json({ release: number }, { headers })),
    Effect.catchTag("Refusal", ({ message, fix }) =>
      Effect.succeed(
        Response.json(
          { release, refused: [message, fix].filter(Boolean).join(" ") },
          { status: 422, headers },
        ),
      ),
    ),
    Effect.orDie,
  );
});
