import { expect, it } from "vitest";

import { writeBuildScript, openFolder, writeBuild, type OnFinish } from "../run-command.ts";

const project = {
  account: "a".repeat(32),
  name: "school",
  address: "https://school.example",
  studio: "https://studio.school.example",
};

async function openSite(
  onTestFinished: OnFinish,
  build: string,
  settings = JSON.stringify(project),
) {
  const folder = await openFolder(onTestFinished);
  await folder.write("pakshi.json", settings);
  await writeBuildScript(folder, build);
  return folder;
}

async function builtSite(onTestFinished: OnFinish, build = "", settings?: string) {
  const folder = await openSite(onTestFinished, build, settings);
  await writeBuild(folder);
  return folder;
}

it("keeps Pakshi deploy available when the owner's build fails", async ({ onTestFinished }) => {
  const { pakshi, read } = await openSite(
    onTestFinished,
    `
    import { copyFileSync } from "node:fs";
    copyFileSync("pakshi.json", "during-build.json");
    process.exit(1);
  `,
  );
  const attempt = await pakshi("runtime", "--json");
  expect(attempt.code).toBe(1);
  expect(JSON.parse(attempt.stdout)).toMatchObject({ error: { code: "BuildFailed" } });
  expect(await read("pakshi.json")).toBe(JSON.stringify(project));
  expect(await read("during-build.json")).toBe(JSON.stringify(project));
  const retry = await pakshi("deploy", "--dry-run", "--json");
  expect(JSON.parse(retry.stdout)).toMatchObject({ error: { code: "BuildFailed" } });
});

it("keeps the project intact when the Studio address needs a sign-in", async ({
  onTestFinished,
}) => {
  const settings = JSON.stringify({ ...project, studio: undefined });
  const { pakshi, read } = await builtSite(onTestFinished, "", settings);
  const attempt = await pakshi("runtime", "--json");
  expect(attempt.code).toBe(1);
  expect(JSON.parse(attempt.stdout)).toMatchObject({ error: { code: "SignInNeeded" } });
  expect(await read("pakshi.json")).toBe(settings);
});

it("keeps the project intact when the Runtime output cannot be written", async ({
  onTestFinished,
}) => {
  const { pakshi, read, write } = await builtSite(onTestFinished);
  await write(".pakshi", "occupied");
  const attempt = await pakshi("runtime", "--json");
  expect(attempt.code).toBe(1);
  expect(JSON.parse(attempt.stdout)).toMatchObject({ error: { code: "PlatformError" } });
  expect(await read("pakshi.json")).toBe(JSON.stringify(project));
});

it("refuses to switch deployment tools over a project edited during the build", async ({
  onTestFinished,
}) => {
  const edited = JSON.stringify({ ...project, name: "college" });
  const { pakshi, read } = await builtSite(
    onTestFinished,
    `
    import { writeFileSync } from "node:fs";
    writeFileSync("pakshi.json", ${JSON.stringify(edited)});
  `,
  );
  const attempt = await pakshi("runtime", "--json");
  expect(attempt.code).toBe(1);
  expect(JSON.parse(attempt.stdout)).toMatchObject({ error: { code: "ProjectChanged" } });
  expect(await read("pakshi.json")).toBe(edited);
  await expect(read(".pakshi/runtime/wrangler/wrangler.jsonc")).rejects.toThrow("ENOENT");
});

it("gives the existing app's Runtime the same private visits scope in both upload formats", async ({
  onTestFinished,
}) => {
  const { pakshi, read } = await builtSite(
    onTestFinished,
    "",
    JSON.stringify({ ...project, visitsWorker: "reports" }),
  );
  const built = await pakshi("runtime", "--json");
  expect(built.code).toBe(0);
  const config = ".pakshi/runtime/.cloudflare/output/v1/workers/default/worker.config.json";
  expect(JSON.parse(await read(config))).toMatchObject({
    env: {
      VISITS: { type: "worker", worker: "reports", props: { site: "external-school" } },
      VISITS_SITE: { type: "text", value: "external-school" },
    },
  });
  expect(JSON.parse(await read(".pakshi/runtime/wrangler/wrangler.jsonc"))).toMatchObject({
    vars: { VISITS_SITE: "external-school" },
    services: expect.arrayContaining([
      { binding: "VISITS", service: "reports", props: { site: "external-school" } },
    ]),
  });
});

it("refuses to package an incapable Runtime for a scoped site even offline", async ({
  onTestFinished,
}) => {
  const folder = await openSite(onTestFinished, "");
  const { pakshi, read } = folder;
  await writeBuild(folder, {
    schools: { made: "records", fields: { name: { kind: "text" } } },
    classes: {
      made: "records",
      fields: { school: { kind: "reference", to: "schools" } },
      staffScope: "school",
    },
  });
  const attempt = await pakshi("runtime", "--json");
  expect(attempt.code).toBe(1);
  expect(attempt.stdout).toContain("staffScope");
  expect(await read("pakshi.json")).toBe(JSON.stringify(project));
  await expect(read(".pakshi/runtime/wrangler/wrangler.jsonc")).rejects.toThrow("ENOENT");
});
