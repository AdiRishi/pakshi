import { readFile, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";

import type { SiteDefinition } from "@repo/definition";
import { menusWithoutLanguage } from "@repo/definition/check";
import { addedModulesFile, fromPakshi, workerCompatibility } from "@repo/definition/hosting";
import { checkTexts, untranslatedTexts } from "@repo/definition/texts";
import { Miniflare, Response as WorkerResponse } from "miniflare";
import type { Alias } from "vite";

import { buildAddedModules, definitionOf } from "./added-modules.ts";
import { builtWorker } from "./built.ts";
import { textsOfRuntime } from "./bundled-runtime.ts";
import { textsOfApp } from "./existing-app/find-files.ts";
import { nameWorker } from "./name-worker.ts";

/** Stops for a sentence of the site that can't be used, and warns of what a language doesn't have. */
async function checkWords(definition: SiteDefinition, warn: (line: string) => void) {
  const texts = await textsOfRuntime();
  const mistakes = checkTexts(definition, texts);
  if (mistakes.length) throw new Error(mistakes.join("\n"));
  [...untranslatedTexts(definition, texts), ...menusWithoutLanguage(definition)].forEach(warn);
}

async function readTexts(root: string) {
  const files = await textsOfApp(root);
  const read = async (file: string) =>
    [basename(file, ".json"), JSON.parse(await readFile(join(root, "src", file), "utf8"))] as const;
  return Object.fromEntries(await Promise.all(files.map(read)));
}

/** Checks the site in an app before the app is built. A mistake stops the build. */
export async function checkApp(
  root: string,
  alias: readonly Alias[],
  warn: (line: string) => void,
) {
  await checkWords({ ...(await definitionOf(root, alias)), texts: await readTexts(root) }, warn);
}

/**
 * Starts a site that was just built, asks it for its definition, and writes that beside the build, with
 * the modules that it added. So a site that can't start fails here, and not when it is deployed.
 * `warn` hears what stops nothing.
 */
export async function describeBuild(root: string, output: string, warn: (line: string) => void) {
  const miniflare = new Miniflare({
    cf: false,
    workers: [
      {
        config: {
          name: "site",
          ...workerCompatibility,
          manifest: await builtWorker(output),
          env: {
            PAKSHI: {
              type: "fetcher",
              handler: () => new WorkerResponse("The site is only being built.", { status: 503 }),
            },
          },
        },
      },
      {
        config: {
          name: "asker",
          ...workerCompatibility,
          manifest: {
            mainModule: "index.js",
            modules: {
              "index.js": {
                type: "esm",
                contents: "export default { fetch: (request, env) => env.SITE.fetch(request) }",
              },
            },
          },
          env: { SITE: { type: "worker", worker: "site", props: fromPakshi } },
        },
      },
    ],
  });
  // Miniflare prints the site's own error, and then fails with one that blames the configuration.
  await miniflare.ready.catch(() => {
    throw new Error("The site was built, but it can't start. The error above says why.");
  });
  try {
    const asker = await miniflare.getWorker("asker");
    const response = await asker.fetch("https://site/pakshi/definition");
    const answer = await response.text();
    if (!response.ok) throw new Error(`The site was built, but it can't start. ${answer}`);
    const definition: SiteDefinition = JSON.parse(answer);
    await checkWords(definition, warn);
    await writeFile(join(output, "definition.json"), `${answer}\n`);
    const added = await buildAddedModules(root, definition.modules);
    await writeFile(join(output, addedModulesFile), added.code);
    await nameWorker(root, output, definition);
  } finally {
    await miniflare.dispose();
  }
}
