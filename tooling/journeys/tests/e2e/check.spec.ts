import { execFile } from "node:child_process";
import { glob, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";

import { expect } from "@playwright/test";

import { test } from "../installed-site.ts";

const run = promisify(execFile);

async function addPrivateRecords(cwd: string) {
  const [archive] = await Array.fromAsync(glob("pakshi-packages/pakshi-auth-*.tgz", { cwd }));
  if (!archive) throw new Error("The local kit is missing Auth.");
  await run("pnpm", ["add", "--offline", `./${archive}`], { cwd });
  const config = join(cwd, "pakshi.config.ts");
  const source = await readFile(config, "utf8");
  const imports = 'import { auth } from "@pakshi/auth";\nimport { data } from "pakshi";\n';
  const modules = `modules: {
    "rider-accounts": auth(),
    "work-orders": data({ collections: {
      repairs: { label: "Repairs", fields: { bike: "text" }, managed: { stage: "text" } },
    } }),`;
  await writeFile(config, imports + source.replace("modules: {", modules));
  return archive;
}

test("the installed guide covers the local Auth archive, SDK aliases and staffAction", async ({
  createSite,
}) => {
  const cwd = await createSite("records-guide");
  const docs = () => run("pnpm", ["exec", "pakshi", "docs"], { cwd });
  const starter = await docs();
  const archive = await addPrivateRecords(cwd);
  expect(starter.stdout).toContain(`pnpm add ./${archive}`);
  const configured = await docs();
  expect(configured.stdout).toContain('site["rider-accounts"].handle(request)');
  expect(configured.stdout).toContain('site["work-orders"]["repairs"].create(');
  expect(configured.stdout).toMatch(/staffAction\(.+StaffInvocation\).+StaffDecision/u);
});

test("check exercises the owner's empty list and accepts an explicit refusal", async ({
  createSite,
}) => {
  const cwd = await createSite("private-records");
  await addPrivateRecords(cwd);
  await expect(run("pnpm", ["check"], { cwd })).rejects.toMatchObject({
    stderr: expect.stringMatching(/staffAction.*repairs/u),
  });

  const worker = join(cwd, "src/worker.ts");
  await rename(worker, join(cwd, "src/site.ts"));
  await writeFile(
    worker,
    `import Site from "./site.ts";
     import type { StaffDecision, StaffInvocation } from "pakshi/server";
     export default class Shop extends Site {
       async staffAction(input: StaffInvocation): Promise<StaffDecision> {
         if (input.operation === "list") return { status: "forbidden" };
         throw new Error("Cannot change a repair.");
       }
     }`,
  );
  await run("pnpm", ["check"], { cwd });
  await writeFile(
    worker,
    `import Site from "./site.ts";
     import type { StaffDecision, StaffInvocation } from "pakshi/server";
     export default class Shop extends Site {
       async staffAction(input: StaffInvocation): Promise<StaffDecision> {
         if (!input.actor.owner) return { status: "forbidden" };
         return {
           status: "allowed",
           cards: [{ id: "placeholder", title: "No bikes", description: "Empty", choices: [] }],
         };
       }
     }`,
  );
  await expect(run("pnpm", ["check"], { cwd })).rejects.toMatchObject({
    stderr: expect.stringMatching(/invalid decision.*repairs/u),
  });
});
