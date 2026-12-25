import type { Bindings } from "./bindings.ts";

/** For one request. A site's code can be anything, and the platform pays for it. */
const siteLimits = { cpuMs: 5_000, subRequests: 500 };
/** A Runtime hashes passwords and makes images, and all its code is Pakshi's. */
const runtimeLimits = { cpuMs: 30_000, subRequests: 2_000 };

/** Who asks: `Door` in `apps/runtime`. Without one it is the Runtime's public address. */
type Door = { readonly door: "site"; readonly release: number } | { readonly door: "platform" };

export const siteOf = (namespace: DispatchNamespace, project: string) =>
  namespace.get(project, {}, { limits: siteLimits });

export const runtimeOf = (namespace: DispatchNamespace, project: string, door?: Door) =>
  namespace.get(project, { ...(door && { props: door }) }, { limits: runtimeLimits });

/** A script that doesn't exist, not yet everywhere, or no longer. */
export const isMissing = ({ message }: Error) =>
  message.startsWith("Worker not found") || message.includes("has been deleted");

/** Throws if a project starts more than it may. What it asked for has to come again later. */
export async function checkRate({ STARTS }: Bindings, project: string, what: string) {
  const { success } = await STARTS.limit({ key: `${project} ${what}` });
  if (!success) throw new Error(`The project ${project} started too many ${what} in a minute.`);
}
