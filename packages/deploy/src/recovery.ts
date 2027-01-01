import type {
  RecoveryDecision,
  RecoveryProof,
  RecoveryStart,
  RecoveryStatus,
} from "@repo/definition/deployment-api";
import * as Effect from "effect/Effect";

import { Account, readAccountName } from "./cloudflare/account.ts";
import { openLiveRuntime } from "./live-runtime.ts";
import { runtimeAsker } from "./site/asking/ask-runtime.ts";
import { RuntimeFailed } from "./site/errors.ts";

/**
 * Asks a standalone Runtime to recover Studio. It verifies the administrator with Cloudflare itself,
 * so nothing here proves who somebody is.
 */
export const openRecovery = Effect.fn("openRecovery")(function* (name: string) {
  const { id } = yield* Account;
  // Each authorization works once. An automatic retry of a lost reply would only report it as used.
  const { once } = runtimeAsker({ who: "Pakshi's Runtime", ...(yield* openLiveRuntime(name)) });
  const ask = <A>(...[doing, call]: Parameters<typeof once<A>>) =>
    once(doing, call).pipe(
      Effect.catchTag("NotYet", ({ last }) =>
        Effect.fail(
          new RuntimeFailed({
            doing,
            detail: `${last}. Check that the site runs a Runtime with Studio recovery, then run \`npx pakshi recover status\`.`,
          }),
        ),
      ),
    );
  const sameAccount = Effect.fnUntraced(function* (status: typeof RecoveryStatus.Type) {
    if (status.account !== id)
      return yield* new RuntimeFailed({
        doing: "check the site's account",
        detail: `It was deployed in account ${status.account}, and pakshi.json names ${id}.`,
      });
    return status;
  });
  return {
    status: ask("read the recovery request", ({ deployment }) => deployment.recovery()).pipe(
      Effect.flatMap(sameAccount),
    ),
    start: Effect.fnUntraced(function* (
      client: (typeof RecoveryStart.Type)["client"],
      decision: typeof RecoveryDecision.Type,
    ) {
      const accountName = yield* readAccountName;
      return yield* ask("prepare the Cloudflare authorization", ({ deployment }) =>
        deployment.startRecovery({ payload: { client, accountName, decision } }),
      );
    }),
    confirm: (proof: typeof RecoveryProof.Type) =>
      ask("confirm the administrator", ({ deployment }) =>
        deployment.confirmRecovery({ payload: proof }),
      ),
  };
});
