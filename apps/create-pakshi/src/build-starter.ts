import { copyFileSync, cpSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";

const example = "../../examples/weekend-walks";
const site: {
  scripts: Record<string, string>;
  dependencies: Record<string, string>;
  devDependencies: Record<string, string>;
} = JSON.parse(readFileSync(join(example, "package.json"), "utf8"));
const workspace: { packageManager: string; engines: { node: string } } = JSON.parse(
  readFileSync("../../package.json", "utf8"),
);
const cli: { name: string; version: string } = JSON.parse(
  readFileSync("../cli/package.json", "utf8"),
);

function installedVersions(packages: Record<string, string>) {
  return Object.fromEntries(
    Object.keys(packages).map((name) => {
      const path = join(example, "node_modules", name, "package.json");
      const { version }: { version: string } = JSON.parse(readFileSync(path, "utf8"));
      return [name, version];
    }),
  );
}

const manifest = {
  ...site,
  packageManager: workspace.packageManager,
  engines: workspace.engines,
  scripts: { ...site.scripts, build: "pakshi build", dev: "pakshi dev", check: "pakshi check" },
  dependencies: installedVersions(site.dependencies),
  devDependencies: { ...installedVersions(site.devDependencies), [cli.name]: cli.version },
};
export type StarterManifest = typeof manifest;

writeFileSync("dist/manifest.json", JSON.stringify(manifest));
cpSync("starter", "dist/starter", { recursive: true });
for (const entry of [
  "src",
  "public",
  "cloudflare.config.ts",
  "pakshi.config.ts",
  "tsconfig.json",
  "vite.config.ts",
]) {
  cpSync(join(example, entry), join("dist/starter", entry), {
    recursive: true,
    filter: (path) => basename(path) !== "routeTree.gen.ts",
  });
}
// Package managers can omit .gitignore or rename it to .npmignore.
copyFileSync(join(example, ".gitignore"), "dist/gitignore");
