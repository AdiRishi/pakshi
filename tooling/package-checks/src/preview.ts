import { execFileSync } from "node:child_process";
import { appendFile, writeFile } from "node:fs/promises";
import { join } from "node:path";

import { pack } from "./pack.ts";

export async function installPreview(directory: string) {
  const { "create-pakshi": generator, ...overrides } = pack(directory, [
    "create-pakshi",
    "@pakshi/cli",
    "pakshi",
    "@pakshi/auth",
    "@pakshi/forms",
    "@pakshi/content",
    "@pakshi/media",
  ]);
  await writeFile(
    join(directory, "package.json"),
    JSON.stringify({
      private: true,
      dependencies: { "create-pakshi": generator },
    }),
  );
  execFileSync("pnpm", ["install", "--prefer-offline", "--ignore-scripts"], { cwd: directory });
  return {
    create: join(directory, "node_modules/.bin/create-pakshi"),
    async install(site: string) {
      await appendFile(
        join(site, "pnpm-workspace.yaml"),
        "\noverrides: " + JSON.stringify(overrides) + "\n",
      );
      execFileSync("pnpm", ["install", "--prefer-offline"], { cwd: site, stdio: "inherit" });
    },
  };
}
