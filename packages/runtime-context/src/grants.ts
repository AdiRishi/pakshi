import type { StaffOperation } from "@pakshi/runtime";

import type { LoadedModules } from "./modules.ts";

/**
 * Full names of the permissions that allow something in a module, with those of other modules
 * that include one of them. `null` allows every member.
 */
export function grantsFor(
  modules: LoadedModules,
  module: string,
  { permission }: Pick<StaffOperation, "permission">,
): readonly string[] | null {
  if (permission === null) return null;
  const own = [permission].flat().map((name) => `${module}.${name}`);
  const including = Array.from(modules).flatMap(
    ([
      other,
      {
        module: { permissions },
      },
    ]) =>
      Object.entries(permissions).flatMap(([name, { includes = [] }]) =>
        includes.some((included) => own.includes(included)) ? [`${other}.${name}`] : [],
      ),
  );
  return [...own, ...including];
}
