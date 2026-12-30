import { writeFileSync } from "node:fs";

import { definitionOf, hasSiteFile, inspectFramework } from "@repo/local";

import { features, type Inspection } from "./inspection.ts";

// Vite needs its native parser. Project code runs after we give up access to native addons.
process.permission.drop("addons");
const root = process.cwd();
const build = await inspectFramework(root).catch(() => null);

async function configuredModules() {
  const site = await definitionOf(root, build?.alias);
  return {
    features: features.filter((key) => site[key]),
    added: Object.values(site.modules ?? {}).map(({ id }) => id),
    collections: [...new Set(Object.values(site.collections).map(({ made }) => made))],
  };
}

const site = hasSiteFile(root) ? await configuredModules().catch(() => null) : null;
// Leave stdout and stderr to dependencies and project code. Neither reaches the caller.
const result: typeof Inspection.Type = { framework: build?.name ?? null, site };
writeFileSync(3, JSON.stringify(result));
