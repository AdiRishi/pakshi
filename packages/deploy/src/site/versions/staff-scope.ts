import * as Effect from "effect/Effect";

import type { RuntimeBuild } from "../../build/runtime-build.ts";
import type { RuntimeClient } from "../asking/runtime-client.ts";
import { StaffScopeUnsupported } from "../errors.ts";

type Status = Effect.Success<RuntimeClient["status"]>;

const incompatible = () =>
  new StaffScopeUnsupported({
    message:
      "This site needs a Runtime that enforces staffScope. Rebuild with the current staff restrictions and deploy a compatible Runtime.",
  });

export const checkScopeSupport = (
  runtime: Pick<RuntimeBuild, "enforcesStaffScope">,
  required: boolean,
) => (required && !runtime.enforcesStaffScope ? Effect.fail(incompatible()) : Effect.void);

/** A restricted release cannot use the live fallback when its own version is missing. */
export const checkScopePin = Effect.fnUntraced(function* (
  status: Status,
  release: number,
  required = false,
  expected?: string,
) {
  if (!required && !status.staffScope?.required) return;
  const capable = status.staffScope?.capable;
  const pin = status.releases.find((one) => one.release === release)?.version;
  if (
    !capable?.includes(status.runtimes.live) ||
    !capable.includes(status.version) ||
    !pin ||
    !capable.includes(pin) ||
    (expected !== undefined && (pin !== expected || status.version !== expected))
  )
    return yield* incompatible();
});

/** Only a capable shell can replace an existing Worker that cannot report its restrictions. */
export const checkScopeReplacement = Effect.fnUntraced(function* (
  runtime: Pick<RuntimeBuild, "enforcesStaffScope">,
  status: Status | null,
  visitors: number | undefined,
) {
  if (!status && !runtime.enforcesStaffScope)
    return yield* new StaffScopeUnsupported({
      message:
        "Pakshi couldn't check whether the live site requires staffScope. Retry when the Runtime answers or deploy a Runtime that enforces staffScope.",
    });
  if (!status?.staffScope?.required) return;
  yield* checkScopeSupport(runtime, true);
  if (status.live !== null) yield* checkScopePin(status, status.live);
  if (visitors !== undefined && visitors !== status.live) yield* checkScopePin(status, visitors);
});
