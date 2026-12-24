import type { AccessProblem, ProblemReport } from "@repo/access-contract/site";
import { defineSiteModule } from "pakshi";

export type { AccessProblem, ProblemReport } from "@repo/access-contract/site";

/** Says which private resources a signed-in visitor can open. Needs Customers and Auth. */
export function access() {
  return defineSiteModule({
    id: "access",
    runtime: "@pakshi/access-runtime",
    options: {},
    client(connection) {
      const resources = async (requested: readonly string[] | null) =>
        new Set(await connection.invoke<string[]>("resources", requested));
      return {
        async has(resource: string) {
          return (await resources([resource])).has(resource);
        },
        hasMany(requested: readonly string[]) {
          return resources(requested);
        },
        resources() {
          return resources(null);
        },
        /** Record this listener's access check and return a short-lived reference for support. */
        reportProblem(problem: AccessProblem) {
          return connection.invoke<ProblemReport>("reportProblem", problem);
        },
      };
    },
  });
}
