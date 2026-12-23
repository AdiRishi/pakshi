import { execFile } from "node:child_process";
import { glob, readFile, rename, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";

import { expect } from "@playwright/test";

import { test } from "../installed-site.ts";

const run = promisify(execFile);

test("check catches a missing staffAction but accepts a site that denies access", async ({
  createSite,
}) => {
  const cwd = await createSite("private-records");
  const [archive] = await Array.fromAsync(glob("pakshi-packages/pakshi-auth-*.tgz", { cwd }));
  if (!archive) throw new Error("The local kit is missing Auth.");
  await run("pnpm", ["add", "--offline", `./${archive}`], { cwd });
  const config = join(cwd, "pakshi.config.ts");
  const source = await readFile(config, "utf8");
  const imports = 'import { auth } from "@pakshi/auth";\nimport { data } from "pakshi";\n';
  const modules = `modules: {
    members: auth(),
    orders: data({ collections: {
      repairs: { label: "Repairs", fields: { bike: "text" }, managed: { stage: "text" } },
    } }),`;
  await writeFile(config, imports + source.replace("modules: {", modules));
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
});
