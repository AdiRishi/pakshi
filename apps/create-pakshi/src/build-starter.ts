import { copyFileSync, cpSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";

const workspace: { packageManager: string; engines: { node: string } } = JSON.parse(
  readFileSync("../../package.json", "utf8"),
);
const cli: { name: string; version: string } = JSON.parse(
  readFileSync("../cli/package.json", "utf8"),
);

function installedVersions(example: string, packages: Record<string, string>) {
  return Object.fromEntries(
    Object.keys(packages).map((name) => {
      const path = join(example, "node_modules", name, "package.json");
      const { version }: { version: string } = JSON.parse(readFileSync(path, "utf8"));
      return [name, version];
    }),
  );
}

function template(name: string) {
  const example = join("../../examples", name);
  const site: {
    scripts: Record<string, string>;
    dependencies: Record<string, string>;
    devDependencies: Record<string, string>;
  } = JSON.parse(readFileSync(join(example, "package.json"), "utf8"));
  const directory = join("dist/templates", name);
  cpSync("starter", directory, { recursive: true });
  for (const entry of [
    "README.md",
    "scripts",
    "src",
    "public",
    ...(existsSync(join(example, "tests")) ? ["tests"] : []),
    "cloudflare.config.ts",
    "pakshi.config.ts",
    "tsconfig.json",
    "vite.config.ts",
  ]) {
    cpSync(join(example, entry), join(directory, entry), {
      recursive: true,
      filter: (path) => basename(path) !== "routeTree.gen.ts",
    });
  }
  copyFileSync(join(example, "project-guide.md"), join(directory, "AGENTS.md"));
  // Package managers can omit .gitignore or rename it to .npmignore.
  copyFileSync(join(example, ".gitignore"), join(directory, "gitignore"));
  return {
    ...site,
    packageManager: workspace.packageManager,
    engines: workspace.engines,
    scripts: {
      ...site.scripts,
      build: "pakshi build",
      dev: "pakshi dev",
      demo: "node scripts/demo.ts",
      check: "pakshi check",
    },
    dependencies: installedVersions(example, site.dependencies),
    devDependencies: {
      ...installedVersions(example, site.devDependencies),
      [cli.name]: cli.version,
    },
  };
}

const templates = {
  starter: template("starter"),
  "weekend-walks": template("weekend-walks"),
  "repair-shop": template("repair-shop"),
};
export type Templates = typeof templates;
writeFileSync("dist/templates.json", JSON.stringify(templates));
