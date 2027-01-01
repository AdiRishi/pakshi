import { execFile } from "node:child_process";
import { copyFile, mkdir, symlink, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { promisify } from "node:util";

import { installPacked } from "@repo/packaging/packed-copy";

const run = promisify(execFile);
const here = resolve(import.meta.dirname, "../..");

export async function runWithProvider(sourceFile: string, name: string, example: string) {
  await using sdk = await installPacked(here, [
    "pakshi",
    "effect",
    "@types/node",
    "@types/react",
    "react",
    "@tanstack/react-router",
    "@cloudflare/workers-types",
  ]);
  const source = join(sdk.project, "provider");
  await mkdir(source);
  await copyFile(join(import.meta.dirname, sourceFile), join(source, "index.ts"));
  await writeFile(
    join(source, "package.json"),
    JSON.stringify({
      name,
      version: "1.0.0",
      type: "module",
      exports: "./index.js",
      files: ["index.js", "index.d.ts"],
      peerDependencies: { "@pakshi/module": "*" },
    }),
  );
  const compile = async (cwd: string) =>
    run(
      join(here, "node_modules/.bin/tsc"),
      ["--strict", "--module", "nodenext", "--target", "esnext", "--declaration", "index.ts"],
      { cwd },
    ).catch(({ stdout }: { stdout: string }) => {
      throw new Error(stdout);
    });
  await compile(source);
  await using site = await installPacked(source, []);
  for (const name of ["@pakshi", "pakshi", "effect", "@types", "react", "@tanstack", "@cloudflare"])
    await symlink(
      join(sdk.project, "node_modules", name),
      join(site.project, "node_modules", name),
    );
  await writeFile(join(site.project, "package.json"), JSON.stringify({ type: "module" }));
  await writeFile(join(site.project, "index.ts"), example);
  await compile(site.project);
  const { stdout } = await run(process.execPath, ["index.js"], { cwd: site.project });
  return stdout;
}
