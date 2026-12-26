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
