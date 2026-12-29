import type { SiteDefinition } from "@repo/definition";
import { Refusal } from "@repo/module/runtime";

import { faultOfAdded, modules as known } from "./modules.ts";

/** Why this Runtime can't work with a release, or `null`. A site brings the modules that it adds. */
export function refuseMissing({ modules = {} }: SiteDefinition) {
  const missing = Object.values(modules).find(({ id }) => !known.some((one) => one.id === id));
  if (!missing) return null;
  if (faultOfAdded !== null) return new Refusal({ code: "invalid", message: faultOfAdded });
  return new Refusal({
    code: "invalid",
    message: `This release uses the module ${missing.id}, and the site's Runtime doesn't have it.`,
    fix: "Deploy the site from the source that adds it. If you use a tool of your own, run `npx pakshi runtime` there and upload the Runtime before the site.",
  });
}

/** A stored release can predate an action. It stays readable without the new grant. */
export function refuseUndeclared({ modules = {} }: SiteDefinition) {
  for (const { id, permissions } of Object.values(modules)) {
    const installed = known.find((one) => one.id === id);
    for (const { about, name } of installed?.operations ?? []) {
      const can = about.who.staff?.can;
      if (typeof can === "string" && can.startsWith(`${id}.`) && !permissions?.[can])
        return new Refusal({
          code: "invalid",
          message: `The operation ${name} needs "${can}". Declare it in the permissions of ${id}.`,
        });
    }
  }
  return null;
}
