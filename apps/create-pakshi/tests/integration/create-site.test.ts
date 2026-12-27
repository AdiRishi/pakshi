import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempDisposableSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import starter from "@example/starter/package.json" with { type: "json" };
import { installPacked } from "@repo/packaging/packed-copy";
import { expect, it } from "vitest";

import type { Manifest } from "../../src/manifest.ts";

function releasedVersions(packages: Manifest["dependencies"]) {
  const modules = "node_modules/@example/starter/node_modules";
  return Object.fromEntries(
    Object.entries(packages).map(([name, spec]) => {
      const directory = spec.startsWith("workspace:") ? "dist" : "";
      const path = join(modules, name, directory, "package.json");
      const release: Pick<Manifest, "name" | "version"> = JSON.parse(readFileSync(path, "utf8"));
      return [release.name, release.version] as const;
    }),
  );
}

it("ships a private site pinned to the packages the starter runs with", async () => {
  await using packed = await installPacked(resolve("."), []);
  const { bin }: { bin: { "create-pakshi": string } } = JSON.parse(
    readFileSync(join(packed.installed, "package.json"), "utf8"),
  );
  const command = join(packed.installed, bin["create-pakshi"]);
  execFileSync(process.execPath, [command, "My Club", "--yes", "--no-install"], {
    cwd: packed.project,
  });

  const site = join(packed.project, "My Club");
  const manifest: Manifest = JSON.parse(readFileSync(join(site, "package.json"), "utf8"));
  expect(manifest).toMatchObject({
    name: "my-club",
    private: true,
    scripts: { test: expect.not.stringContaining("../") },
  });
  expect(manifest.dependencies).toEqual(releasedVersions(starter.dependencies));
  expect(manifest.devDependencies).toEqual(releasedVersions(starter.devDependencies));
  expect(readdirSync(join(site, "src/routes"))).toContain("index.tsx");
  expect(readFileSync(join(site, ".gitignore"), "utf8")).toContain(".pakshi/");
  expect(readFileSync(join(site, "AGENTS.md"), "utf8")).toContain("node_modules/pakshi/docs/");
});

it("refuses to change an existing project in the current folder", () => {
  using site = mkdtempDisposableSync(join(tmpdir(), "create-pakshi-"));
  const path = join(site.path, "package.json");
  const original = Buffer.from('{ "name": "my-existing-site" }\r\n');
  writeFileSync(path, original);

  const command = resolve("dist/index.js");
  const { status, stderr } = spawnSync(process.execPath, [command, ".", "--no-install"], {
    cwd: site.path,
    encoding: "utf8",
  });

  expect(status).toBe(1);
  expect(stderr).toContain(site.path);
  expect(readFileSync(path)).toEqual(original);
  expect(readdirSync(site.path)).toEqual(["package.json"]);
});
