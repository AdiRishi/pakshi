import * as Effect from "effect/Effect";

import { attempt } from "./attempt.ts";
import { storage } from "./environment.ts";
import type { OpenHost } from "./host.ts";
import { openSession, run, type Resources } from "./session.ts";
import type { Target } from "./target.ts";

/** Deletes a site with its data. Repeating an interrupted call finishes it. */
export function destroySite(
  target: Target,
  openHost: OpenHost,
  {
    stored = storage,
    first,
    empty = "refuse",
  }: {
    /** What keeps data, and would survive an ordinary deletion. */
    readonly stored?: (name: string, options: { forceDestroy: true }) => Resources<unknown>;
    /** What has to go before the site's resources, while no deployment can run. */
    readonly first?: () => Promise<void>;
    /** A first deployment can stop before it writes to its record. Then its name says whose it is. */
    readonly empty?: "refuse" | "delete";
  } = {},
) {
  const { name } = target;
  return run(
    Effect.gen(function* () {
      const mode = empty === "delete" ? "create" : "existing";
      const { host, stack } = yield* openSession(target, openHost, mode);
      if (first) yield* attempt(first);
      const existing = yield* stack.created;
      // A deployment that found a name taken has created only some of these.
      const present = ["Data", "Builds", "Files"].filter((id) => existing.includes(id));
      if (present.length) yield* stack.apply(stored(name, { forceDestroy: true }), present);
      yield* stack.destroy;
      yield* attempt(() => host.deleteDatabase());
    }),
  );
}
