import type { SiteCaller } from "@repo/definition/hosting";

import { runtimeLimits, siteLimits } from "./limits.ts";

/** Who asks: `Door` in `apps/runtime`. Without one it is the Runtime's public address. */
type Door =
  | { readonly door: "site" | "preview"; readonly release: number }
  | { readonly door: "platform" };

/** Without `props` it is a visitor, whom the site gives its pages only. */
export const siteOf = (namespace: DispatchNamespace, project: string, props?: SiteCaller) =>
  namespace.get(project, { ...(props && { props }) }, { limits: siteLimits });

export const runtimeOf = (namespace: DispatchNamespace, project: string, door?: Door) =>
  namespace.get(project, { ...(door && { props: door }) }, { limits: runtimeLimits });

/** A script that doesn't exist, not yet everywhere, or no longer. */
export const isMissing = ({ message }: Error) =>
  message.startsWith("Worker not found") || message.includes("has been deleted");
