import {
  deployRelease,
  type Change,
  type OperatorSettings,
  type RuntimeBundle,
  type Target,
} from "@repo/deploy";
import type { ReleaseBuild } from "@repo/release-format";
import * as Redacted from "effect/Redacted";

import { cloudflareHost, type OpenHost } from "./host.ts";
import { saveStaffHeader } from "./staff.ts";

async function release(
  { accountId, name, ...bundle }: Target & RuntimeBundle,
  change: Change,
  openHost: OpenHost,
) {
  const target = { accountId, name };
  const { staffToken, ...released } = await deployRelease(
    { ...target, ...bundle },
    change,
    openHost,
  );
  const { headerFile } = await saveStaffHeader(target, `Bearer ${Redacted.value(staffToken)}`);
  return { ...released, headerFile };
}

export function deploy(
  {
    build,
    simulated,
    settings,
    ...target
  }: Target & RuntimeBundle & Extract<Change, { build: ReleaseBuild }>,
  openHost: OpenHost = cloudflareHost,
) {
  return release(target, { build, simulated, settings }, openHost);
}

export function rollback(
  {
    buildId,
    settings,
    ...target
  }: Target & RuntimeBundle & { buildId?: string | undefined; settings: OperatorSettings },
  openHost: OpenHost = cloudflareHost,
) {
  return release(target, { rollback: buildId, settings }, openHost);
}
