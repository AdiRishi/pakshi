import { existsSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import { parseSync } from "vite";

import { generatedFile } from "../register.ts";
import { valuesOf } from "../statements.ts";
import { writeGenerated } from "../with-wrangler.ts";
import type { AppWorker } from "./read-app.ts";

export const ownWorker = "src/worker.ts";
export const siteFile = "src/site.ts";

const siteCode = (name: string) => `import { defineSite } from "pakshi";

export const site = defineSite({
  name: ${JSON.stringify(name)},
  timeZone: "${Intl.DateTimeFormat().resolvedOptions().timeZone}",
  languages: ["en"],
  data: {},
});
`;

/** The Workers that frameworks bring, and how to stand around them. */
const frameworks = [
  { name: "@tanstack/react-start", handler: "@tanstack/react-start/server-entry" },
  { name: "@astrojs/cloudflare", handler: "@astrojs/cloudflare/entrypoints/server" },
] as const;
const workerCode = (handler: string) => `import handler from "${handler}";

import { withPakshi } from "./pakshi.gen";

export default withPakshi({ fetch: handler.fetch });
`;

/** Whether an app has Pakshi in it already, and isn't a site of Pakshi's own. */
export async function isJoined(root: string) {
  const code = await readFile(join(root, generatedFile), "utf8").catch(() => "");
  const { errors, module, program } = parseSync(generatedFile, code);
  return (
    !errors.length &&
    valuesOf(program).includes("withPakshi") &&
    module.staticImports.some(
      ({ moduleRequest, entries }) =>
        moduleRequest.value === "pakshi/app" &&
        entries.some(({ importName, isType }) => !isType && importName.name === "joinApp"),
    )
  );
}
export const hasSiteFile = (root: string) => existsSync(join(root, siteFile));

/** Writes the files that Pakshi needs in an app, and changes none that is there. */
export async function joinFiles(root: string, app: AppWorker, account: string | null) {
  const manifest = await readFile(join(root, "package.json"), "utf8");
  const written: string[] = [];
  async function write(file: string, code: string) {
    const path = join(root, file);
    if (existsSync(path)) return;
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, code);
    written.push(file);
  }
  if (hasSiteFile(root)) {
    const code = await readFile(join(root, siteFile), "utf8");
    if (!/\bdefineSite\b/u.test(code))
      throw new Error(
        `The app has a ${siteFile} of its own, and Pakshi needs a file with that name. Rename yours and run the command again. Nothing was changed.`,
      );
  }
  const framework = frameworks.find(({ name }) => manifest.includes(`"${name}"`));
  const hasOwnWorker = app.entry !== null && existsSync(join(root, app.entry));
  if (!hasOwnWorker && !framework)
    throw new Error(
      `${app.file} names no file of the app as its Worker, and Pakshi doesn't know the framework. Write a file with \`export default { fetch }\`, name it there, and run the command again. Nothing was changed.`,
    );
  await write(siteFile, siteCode(app.name));
  await write(
    "pakshi.json",
    `${JSON.stringify(
      {
        ...(account !== null && { account }),
        name: app.name,
        ...(app.address !== null && { address: app.address }),
        ownTool: true,
      },
      null,
      2,
    )}\n`,
  );
  if (!hasOwnWorker && framework) await write(ownWorker, workerCode(framework.handler));
  const isNew = !existsSync(join(root, generatedFile));
  await writeGenerated(root);
  if (isNew) written.push(generatedFile);
  return written;
}
