import type { AccessOperations, ShopBinding } from "@repo/payments-contract/api";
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
      };
    },
  };
}
