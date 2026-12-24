import { execFileSync } from "node:child_process";
import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";

import { parseDocument } from "yaml";

import { pack } from "./pack.ts";

export async function installPreview(directory: string) {
  const { "create-pakshi": generator, ...packages } = pack(directory, [
    "create-pakshi",
    "@pakshi/cli",
    "pakshi",
    "@pakshi/auth",
    "@pakshi/email",
    "@pakshi/forms",
    "@pakshi/content",
    "@pakshi/media",
    "@pakshi/commerce",
    "@pakshi/customers",
    "@pakshi/access",
    "@pakshi/subscriptions",
    "@pakshi/stripe",
    "@pakshi/razorpay",
    "@pakshi/mips",
  ]);
  await writeFile(
    join(directory, "package.json"),
    JSON.stringify({
      private: true,
      dependencies: { "create-pakshi": generator },
    }),
  );
  execFileSync("pnpm", ["install", "--prefer-offline", "--ignore-scripts"], { cwd: directory });
  const create = join(directory, "node_modules/.bin/create-pakshi");
  return async function createSite(site: string, example?: string) {
    const args = [site, "--no-install"];
    if (example) args.push("--example", example);
    execFileSync(create, args, {
      cwd: directory,
      stdio: ["ignore", "ignore", "inherit"],
    });
    await mkdir(join(site, "pakshi-packages"));
    const overrides: Record<string, string> = {};
    for (const [name, archive] of Object.entries(packages)) {
      const file = basename(archive);
      const path = "pakshi-packages/" + file;
      await copyFile(join(directory, file), join(site, path));
      overrides[name] = "file:./" + path;
    }
    const workspace = join(site, "pnpm-workspace.yaml");
    const settings = parseDocument(await readFile(workspace, "utf8"));
    for (const [name, archive] of Object.entries(overrides))
      settings.setIn(["overrides", name], archive);
    await writeFile(workspace, settings.toString());
    execFileSync("pnpm", ["install", "--prefer-offline", "--loglevel=error"], {
      cwd: site,
      stdio: "inherit",
    });
  };
}
