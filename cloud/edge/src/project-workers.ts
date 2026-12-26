import type { SiteCaller } from "@repo/definition/hosting";

import type { Bindings } from "./bindings.ts";
import { runtimeLimits, siteLimits } from "./limits.ts";
import { scriptNames } from "./names.ts";

/** Who asks: `Door` in `apps/runtime`. Without one it is the Runtime's public address. */
interface Door {
  readonly door: "site" | "preview";
  readonly release: number;
}

/** One of `Bindings` with the scripts of sites. */
type Sites = "SITES" | "SITE_CANDIDATES" | "PREVIEWS";

/** Without `props` it is a visitor, whom the site gives its pages only. */
export const siteOf = <Where extends Sites>(
  env: Pick<Bindings, "INSTALLATION" | Where>,
  where: Where,
  name: string,
  props?: SiteCaller,
) => {
  const namespace: DispatchNamespace = env[where];
  const script = scriptNames.site(env.INSTALLATION, name);
  return namespace.get(script, { ...(props && { props }) }, { limits: siteLimits });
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
