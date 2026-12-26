import { writeFile } from "node:fs/promises";
import { join } from "node:path";

import type { SiteDefinition } from "@repo/definition";
import { menusWithoutLanguage } from "@repo/definition/check";
import { addedModulesFile, fromPakshi, workerCompatibility } from "@repo/definition/hosting";
import { checkTexts, untranslatedTexts } from "@repo/definition/texts";
import { Miniflare, Response as WorkerResponse } from "miniflare";

import { buildAddedModules } from "./added-modules.ts";
import { builtWorker } from "./built.ts";
import { textsOfRuntime } from "./bundled-runtime.ts";
import { nameWorker } from "./name-worker.ts";
import { findShortRoutes } from "./short-routes.ts";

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
    const texts = await textsOfRuntime();
    const mistakes = [
      ...checkTexts(definition, texts),
      ...(await findShortRoutes(root, definition)),
    ];
    if (mistakes.length) throw new Error(mistakes.join("\n"));
    [...untranslatedTexts(definition, texts), ...menusWithoutLanguage(definition)].forEach(warn);
    await writeFile(join(output, "definition.json"), `${answer}\n`);
    const added = await buildAddedModules(root, definition.modules);
    await writeFile(join(output, addedModulesFile), added.code);
    await nameWorker(root, output, definition);
  } finally {
    await miniflare.dispose();
  }
}
