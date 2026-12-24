import type { AccessOperations } from "@repo/payments-contract/api";
import type { AccessProblem } from "@repo/payments-contract/site";
import type { Connection } from "pakshi";

export function access() {
  return {
    id: "access" as const,
    client(connection: Connection) {
      const resources = async (requested: readonly string[] | null) =>
        new Set(
          await connection.invoke<AccessOperations["resources"]["result"]>("resources", requested),
        );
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
          return connection.invoke<AccessOperations["reportProblem"]["result"]>(
            "reportProblem",
            problem,
          );
        },
      };
    },
  };
}
