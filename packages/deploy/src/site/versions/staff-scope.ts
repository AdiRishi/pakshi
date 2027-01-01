import { hasStaffScope, type SiteDefinition } from "@repo/definition";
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
    !capable?.includes(status.version) ||
    ((status.live !== null || status.staffScope?.required) &&
      !capable.includes(status.runtimes.live)) ||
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
  definition: SiteDefinition,
  status: Status | null,
  { site, runtime: worker }: { readonly site: Site; readonly runtime: Worker },
) {
  if (status?.staffScope?.required) {
    yield* checkScopeSupport(runtime, true);
    if (status.live !== null) yield* checkScopePin(status, status.live);
    const visitors = site?.release;
    if (visitors !== undefined && visitors !== status.live) yield* checkScopePin(status, visitors);
    return;
  }

  const unscoped = knownUnscoped(status, site, worker);
  // A capable shell can repair a silent, potentially restricted site. Recheck the pin after preparation.
  if (!status && !unscoped && runtime.enforcesStaffScope) return;
  if (
    hasStaffScope(definition) &&
    status?.live !== null &&
    !status?.staffScope?.capable.includes(status.runtimes.live)
  )
    return yield* new StaffScopeUnsupported({
      message:
        "Before adding the first staffScope, deploy the current unscoped definition with a Runtime that enforces staffScope. Wait for that release to go live, then deploy the definition with staffScope.",
    });
  if (!unscoped && !runtime.enforcesStaffScope)
    return yield* new StaffScopeUnsupported({
      message:
        "Pakshi couldn't check whether the live site requires staffScope. Retry when the Runtime answers or deploy a Runtime that enforces staffScope.",
    });
});
