import { runtimeLimits, siteLimits } from "./limits.ts";

/** Who asks: `Door` in `apps/runtime`. Without one it is the Runtime's public address. */
type Door =
  | { readonly door: "site" | "preview"; readonly release: number }
  | { readonly door: "platform" };

export const siteOf = (namespace: DispatchNamespace, project: string) =>
  namespace.get(project, {}, { limits: siteLimits });

export const runtimeOf = (namespace: DispatchNamespace, project: string, door?: Door) =>
  namespace.get(project, { ...(door && { props: door }) }, { limits: runtimeLimits });

/** A script that doesn't exist, not yet everywhere, or no longer. */
export const isMissing = ({ message }: Error) =>
  message.startsWith("Worker not found") || message.includes("has been deleted");
