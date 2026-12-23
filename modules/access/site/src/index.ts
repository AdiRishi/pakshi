import type { AccessOperations, ShopBinding } from "@repo/payments-contract/api";
import type { AccessProblem } from "@repo/payments-contract/site";
import type { ClientOptions } from "pakshi/server";

export function access() {
  return {
    id: "access" as const,
    client(binding: ShopBinding<AccessOperations>, visitor: ClientOptions = {}) {
      const resources = async (requested: readonly string[] | null) =>
        new Set(await binding.shop("resources", requested, visitor));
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
          return binding.shop("reportProblem", problem, visitor);
        },
      };
    },
  };
}
