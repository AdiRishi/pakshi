import { execFile, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdir, readdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";

import { expect } from "@playwright/test";

import { test } from "../installed-site.ts";

const run = promisify(execFile);

/** Publishes a service as staff do, and finds it on a site that has no other. */
const publishes = (name: string, other: string) => `
import assert from "node:assert/strict";
import { after, test } from "node:test";

import { startSite } from "@pakshi/cli/testing";

const local = await startSite();
after(() => local.stop());

test("visitors see what staff publish", async () => {
  const { collections } = await local.staff.content("config", null);
  const shown = { collection: "services", fieldsVersion: collections.services?.fieldsVersion ?? "" };
  const data = { name: "${name}", price: 40 };
  const saved = await local.staff.content("save", { ...shown, locale: "en", data });
  assert(saved.status === "saved");
  const { id, version } = saved.draft;
  await local.staff.content("publish", { ...shown, id, locale: "en", version });
  const page = await (await fetch(local.site)).text();
  assert.match(page, /${name}/u);
  assert.doesNotMatch(page, /${other}/u);
});

test("a refusal says what is wrong", async () => {
  await assert.rejects(local.staff.content("list", { collection: "talks", locale: "en" }), /talks/u);
  await assert.rejects(local.emails(), /no Email module/u);
});
`;

test("a site's own tests each start a site, which stops with them", async ({ createSite }) => {
  const cwd = await createSite("own-tests");
  await mkdir(join(cwd, "tests"));
  await writeFile(join(cwd, "tests/one.test.ts"), publishes("Service A", "Service B"));
  await writeFile(join(cwd, "tests/two.test.ts"), publishes("Service B", "Service A"));
  const { stdout } = await run("pnpm", ["check"], { cwd });
  expect(stdout).toContain("ℹ pass 4");

  const temporary = join(cwd, "temporary");
  await mkdir(temporary);
  const script =
    'import { startSite } from "@pakshi/cli/testing"; await startSite(); console.log("ready"); setInterval(() => {}, 1000);';
  const killed = spawn(process.execPath, ["--input-type=module", "-e", script], {
    cwd,
    env: { ...process.env, TMPDIR: temporary },
    stdio: ["ignore", "pipe", "inherit"],
  });
  await once(killed.stdout, "data");
  expect(await readdir(temporary)).not.toEqual([]);
  killed.kill("SIGKILL");
  await expect.poll(() => readdir(temporary)).toEqual([]);
});
