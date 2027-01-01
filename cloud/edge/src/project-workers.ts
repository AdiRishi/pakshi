import { runtimeLimits, siteLimits, type TrafficProfile } from "@repo/cloud-contract/traffic";
import type { SiteCaller } from "@repo/definition/hosting";

import type { Bindings } from "./bindings.ts";
import { previewExpiry, scriptNames } from "./names.ts";
import { trafficFor } from "./traffic.ts";

/** Who asks: `Door` in `apps/runtime`. Without one it is the Runtime's public address. */
interface Door {
  readonly door: "site";
  readonly release: number;
}

/** One of `Bindings` with the scripts of sites. */
type Sites = "SITES" | "SITE_CANDIDATES" | "PREVIEWS";

/** Without `props` it is a visitor, whom the site gives its pages only. */
export const siteOf = async <Where extends Sites>(
  env: Pick<Bindings, "INSTALLATION" | "BUILDS" | "TRAFFIC" | Where>,
  where: Where,
  name: string,
  { props, admitted }: { props?: SiteCaller; admitted?: TrafficProfile } = {},
) => {
  const mode = admitted ?? (await trafficFor(env, name).catch(() => null))?.mode;
  const limits = mode === "observe" ? siteLimits.observe : siteLimits.pilot;
  const namespace: DispatchNamespace = env[where];
  const script = scriptNames.site(env.INSTALLATION, name);
  return namespace.get(script, { ...(props && { props }) }, { limits });
};

export const runtimeOf = (
  { INSTALLATION, RUNTIMES }: Pick<Bindings, "INSTALLATION" | "RUNTIMES">,
  project: string,
  door?: Door | { backup: true },
) =>
  RUNTIMES.get(
    scriptNames.runtime(INSTALLATION, project),
    { ...(door && { props: door }) },
    { limits: runtimeLimits },
  );

/** Both public addresses and workflow dispatch stop at the same instant. */
export async function previewIsOpen({ BUILDS }: Pick<Bindings, "BUILDS">, name: string) {
  const expiry = await BUILDS.get(previewExpiry(name));
  return expiry !== null && Number(await expiry.text()) > Date.now();
}
