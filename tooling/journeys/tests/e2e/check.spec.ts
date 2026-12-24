import { execFile } from "node:child_process";
import { glob, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";

import { expect } from "@playwright/test";

import { test } from "../installed-site.ts";

const run = promisify(execFile);

test("the installed guide covers the local Auth archive and the site's own names", async ({
  createSite,
}) => {
  const cwd = await createSite("records-guide");
  const docs = async () => (await run("pnpm", ["exec", "pakshi", "docs"], { cwd })).stdout;
  const [archive] = await Array.fromAsync(glob("pakshi-packages/pakshi-auth-*.tgz", { cwd }));
  const starter = await docs();
  expect(starter).toContain(`pnpm add ./${archive}`);
  expect(starter).toContain("Add records");
  await run("pnpm", ["add", "--offline", `./${archive}`], { cwd });
  const config = join(cwd, "pakshi.config.ts");
  const source = await readFile(config, "utf8");
  await writeFile(
    config,
    'import { auth } from "@pakshi/auth";\nimport { action, collection, text } from "pakshi";\n' +
      source
        .replace("modules: {", 'modules: { "rider-accounts": auth(),')
        .replace(
          "collections: {",
          "collections: { repairs: collection({ fields: { bike: text() } }),",
        )
        .replace(
          /\}\);\s*$/u,
          '}, [action("repairs", "finish", { label: "Finish", run: () => ({ status: "done" }) })]);',
        ),
  );
  const configured = await docs();
  expect(configured).toContain('site["rider-accounts"].handle(request)');
  expect(configured).toContain("site.data.repairs: bike. Staff actions: finish");
  expect(configured).toContain("runSiteCall(config, this.env, call)");
});
