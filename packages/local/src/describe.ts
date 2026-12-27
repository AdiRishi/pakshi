import { appendFile, readFile, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";

import type { SiteDefinition } from "@repo/definition";
import { menusWithoutLanguage } from "@repo/definition/check";
import { addedModulesFile, fromPakshi, workerCompatibility } from "@repo/definition/hosting";
import { parseSiteDefinition } from "@repo/definition/schema";
import { checkTexts, untranslatedTexts } from "@repo/definition/texts";
import { Miniflare, Response as WorkerResponse } from "miniflare";
import type { Alias } from "vite";

import { buildAddedModules, definitionOf } from "./added-modules.ts";
import { builtWorker } from "./built.ts";
import { textsOfRuntime } from "./bundled-runtime.ts";
import { textsOfApp } from "./existing-app/find-files.ts";
import { nameWorker } from "./name-worker.ts";
import { findShortRoutes } from "./short-routes.ts";

interface Checked {
  readonly root: string;
  readonly definition: SiteDefinition;
  /** Whether the pages are in `src/routes`, as TanStack Start has them. */
  readonly hasRoutes: boolean;
  readonly warn: (line: string) => void;
}

/**
 * Stops for a sentence of the site that can't be used and for a route that is too short, and warns of
 * what a language doesn't have.
 */
async function checkSite({ root, definition, hasRoutes, warn }: Checked) {
  const texts = await textsOfRuntime();
  const mistakes = [
    ...checkTexts(definition, texts),
    ...(hasRoutes ? await findShortRoutes(root, definition) : []),
  ];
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
  alias: readonly Alias[],
  { root, ...how }: Omit<Checked, "definition">,
) {
  const definition = { ...(await definitionOf(root, alias)), texts: await readTexts(root) };
  await checkSite({ root, definition, ...how });
}

/** Vite names these files by content. A file copied from public/assets can keep the same name. */
export const hashedAssets = "assets/hashed";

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
    const definition = parseSiteDefinition(answer);
    await checkSite({ root, definition, hasRoutes: true, warn });
    await writeFile(join(output, "definition.json"), `${answer}\n`);
    const added = await buildAddedModules(root, definition);
    await writeFile(join(output, addedModulesFile), added.code);
    await appendFile(
      join(output, "workers/default/assets/_headers"),
      `\n/${hashedAssets}/*\n  ! Cache-Control\n  Cache-Control: public, max-age=31536000, immutable\n`,
    );
    await nameWorker(root, output, definition);
    return added.sources;
  } finally {
    await miniflare.dispose();
  }
}
