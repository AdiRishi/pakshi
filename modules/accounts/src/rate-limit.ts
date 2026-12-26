import { Call, Limits, type Module, networkOf, Refusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { LimitCalls } from "./contract/index.ts";
import { CurrentAccount } from "./current-account.ts";

const periods = {
  minute: { minutes: 1, wait: "a minute" },
  hour: { minutes: 60, wait: "an hour" },
  day: { minutes: 24 * 60, wait: "a day" },
};

/** How many visitors who aren't signed in can be behind one address, such as in a school. */
const guestsInNetwork = 20;

export const rateLimitLayer = LimitCalls.toLayer(
  Effect.gen(function* () {
    const { take } = yield* Limits;
    const account = yield* CurrentAccount;
    return {
      "limits.take": Effect.fnUntraced(
        function* ({ name, times, per, for: other }) {
          // Whoever looks at a build must not use up what the visitors of the live site may do.
          if ((yield* Call).onlyReads) return;
          const { minutes, wait } = periods[per];
          const limit = (who: readonly string[], most: number) => ({
            name: ["site", name, per, ...who],
            most,
            minutes,
          });
          const ofVisitor = Effect.gen(function* () {
            const accountId = yield* account.id;
            if (accountId !== null) return [limit(["account", accountId], times)];
            const { visitor, rememberGuest } = yield* Call;
            // Otherwise their browser is somebody new with every request.
            rememberGuest();
            return [
              limit(["guest", visitor?.guest ?? ""], times),
              // Whoever deletes the cookie is somebody new each time, but comes from one place.
              limit(["network", networkOf(visitor?.address ?? null)], times * guestsInNetwork),
            ];
          });
          const allowed = yield* take(
            other === null ? yield* ofVisitor : [limit(["other", other], times)],
          );
          if (allowed) return;
          return yield* new Refusal({
            code: "too_many",
            message: `This was done too often. Try again in ${wait}.`,
            fix: `site.rateLimit("${name}") allows it ${times} times per ${per}.`,
          });
        },
        Effect.catchTag("SqlError", Effect.die),
      ),
    };
  }),
);

/** What a site counts itself. It stays a call until an operation can say that it works in a preview. */
export const rateLimitModule: Module<never> = {
  id: "rate_limits",
  migrations: [],
  calls: LimitCalls,
};
