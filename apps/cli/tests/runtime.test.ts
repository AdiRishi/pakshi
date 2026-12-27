import { siteFormat } from "@repo/definition";
import { addedModulesFile, noAddedModules } from "@repo/definition/hosting";
import { expect, it } from "vitest";

import { openFolder } from "./run-command.ts";

const project = {
  account: "a".repeat(32),
  name: "school",
  address: "https://school.example",
  studio: "https://studio.school.example",
};

async function openSite(build: string, settings = JSON.stringify(project)) {
  const folder = await openFolder();
  await folder.write("pakshi.json", settings);
  await folder.write(
    "package.json",
    JSON.stringify({
      dependencies: { pakshi: "1.0.0" },
      scripts: { build: `"${process.execPath}" build.mjs` },
    }),
  );
  await folder.write("build.mjs", build);
  return folder;
}

async function builtSite(build = "", settings?: string) {
  const folder = await openSite(build, settings);
  const output = ".cloudflare/output/v1";
  const files = {
    "definition.json": JSON.stringify({
      format: siteFormat,
      name: "School",
      timeZone: "Australia/Sydney",
      languages: ["en"],
      collections: {},
      pages: {},
      secrets: [],
      handlers: { events: [], jobs: [], actions: [], reports: [], workflows: [] },
    }),
    [addedModulesFile]: noAddedModules,
    "workers/default/worker.config.json": JSON.stringify({
      compatibilityDate: "2026-12-01",
      manifest: { mainModule: "index.js" },
    }),
    "workers/default/bundle/index.js": "export default {}",
    "workers/default/assets/index.html": "School",
  };
  for (const [path, text] of Object.entries(files)) await folder.write(`${output}/${path}`, text);
  return folder;
}

it("keeps Pakshi deploy available when the owner's build fails", async () => {
  const { pakshi, read } = await openSite(`
    import { copyFileSync } from "node:fs";
    copyFileSync("pakshi.json", "during-build.json");
    process.exit(1);
  `);
  const attempt = await pakshi("runtime", "--json");
  expect(attempt.code).toBe(1);
  expect(JSON.parse(attempt.stdout)).toMatchObject({ error: { code: "BuildFailed" } });
  expect(await read("pakshi.json")).toBe(JSON.stringify(project));
  expect(await read("during-build.json")).toBe(JSON.stringify(project));
  const retry = await pakshi("deploy", "--dry-run", "--json");
  expect(JSON.parse(retry.stdout)).toMatchObject({ error: { code: "BuildFailed" } });
});

it("keeps the project intact when the Studio address needs a sign-in", async () => {
  const settings = JSON.stringify({ ...project, studio: undefined });
  const { pakshi, read } = await builtSite("", settings);
  const attempt = await pakshi("runtime", "--json");
  expect(attempt.code).toBe(1);
  expect(JSON.parse(attempt.stdout)).toMatchObject({ error: { code: "SignInNeeded" } });
  expect(await read("pakshi.json")).toBe(settings);
});

it("keeps the project intact when the Runtime output cannot be written", async () => {
  const { pakshi, read, write } = await builtSite();
  await write(".pakshi", "occupied");
  const attempt = await pakshi("runtime", "--json");
  expect(attempt.code).toBe(1);
  expect(JSON.parse(attempt.stdout)).toMatchObject({ error: { code: "PlatformError" } });
  expect(await read("pakshi.json")).toBe(JSON.stringify(project));
});

it("refuses to switch deployment tools over a project edited during the build", async () => {
  const edited = JSON.stringify({ ...project, name: "college" });
  const { pakshi, read } = await builtSite(`
    import { writeFileSync } from "node:fs";
    writeFileSync("pakshi.json", ${JSON.stringify(edited)});
  `);
  const attempt = await pakshi("runtime", "--json");
  expect(attempt.code).toBe(1);
  expect(JSON.parse(attempt.stdout)).toMatchObject({ error: { code: "ProjectChanged" } });
  expect(await read("pakshi.json")).toBe(edited);
  await expect(read(".pakshi/runtime/wrangler/wrangler.jsonc")).rejects.toThrow("ENOENT");
});
