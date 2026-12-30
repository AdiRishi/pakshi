import * as Effect from "effect/Effect";

import type { RuntimeBuild } from "../../build/runtime-build.ts";
import type { RuntimeClient } from "../asking/runtime-client.ts";
import { StaffScopeUnsupported } from "../errors.ts";
import type { Label } from "./label.ts";

type Status = Effect.Success<RuntimeClient["status"]>;
type Support = Partial<Pick<RuntimeBuild, "enforcesStaffScope">>;

const incompatible = () =>
  new StaffScopeUnsupported({
    message:
      "This site needs a Runtime that enforces staffScope. Rebuild with the current staff restrictions and deploy a compatible Runtime.",
  });

export const checkScopeSupport = (runtime: Support, required: boolean) =>
  required && !runtime.enforcesStaffScope ? Effect.fail(incompatible()) : Effect.void;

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

type Site = Pick<Label, "format" | "release"> | null | undefined;
type Worker = Pick<Label, "enforcesStaffScope"> | null | undefined;

/** Older site labels describe visitor traffic, which can be ahead of activation. */
export function knownUnscoped(status: Status | null, site: Site, worker: Worker) {
  if (status?.staffScope) return !status.staffScope.required;
  if (worker?.enforcesStaffScope === "no") return true;
  return site?.format !== undefined && site.format < 6 && (!status || status.live === site.release);
}

export const checkScopeReplacement = Effect.fnUntraced(function* (
  runtime: Support,
  status: Status | null,
  site: Site,
  worker: Worker,
) {
  if (knownUnscoped(status, site, worker)) return;
  if (!status?.staffScope && !runtime.enforcesStaffScope)
    return yield* new StaffScopeUnsupported({
      message:
        "Pakshi couldn't check whether the live site requires staffScope. Retry when the Runtime answers or deploy a Runtime that enforces staffScope.",
    });
  if (!status?.staffScope?.required) return;
  yield* checkScopeSupport(runtime, true);
  if (status.live !== null) yield* checkScopePin(status, status.live);
  const visitors = site?.release;
  if (visitors !== undefined && visitors !== status.live) yield* checkScopePin(status, visitors);
});
