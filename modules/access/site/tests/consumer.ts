import { access } from "@pakshi/access";
import { defineSite } from "pakshi";
import { createClient, type RuntimeBinding } from "pakshi/server";

const config = defineSite({ modules: { access: access() } });

export async function report(binding: RuntimeBinding, cookie: string) {
  const site = createClient(config, { PAKSHI: binding }, { cookie });
  const resource = "harbour-loop";
  const report = await site.access.reportProblem({ resource, checkoutId: crypto.randomUUID() });
  if (report.status === "reported")
    return { code: report.reference, until: new Date(report.expiresAt) };
  // @ts-expect-error The Runtime checks the listener's session and grants.
  await site.access.reportProblem({ resource, userId: "someone", granted: false });
  return site.access.reportProblem({ resource });
}
