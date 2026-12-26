import { readdir, readFile, writeFile } from "node:fs/promises";
import { join, relative } from "node:path";

import type { SiteDefinition } from "@repo/definition";
import { fromPakshi, workerCompatibility } from "@repo/definition/hosting";
import { checkTexts, untranslatedTexts } from "@repo/definition/texts";
import { Miniflare, Response as WorkerResponse } from "miniflare";

import { textsOfRuntime } from "./bundled-runtime.ts";

/** Vite's output for the site's Worker, as Cloudflare's Build Output describes it. */
const bundleOf = (output: string) => join(output, "workers/default/bundle");

/**
 * Starts a site that was just built, asks it for its definition, and writes that beside the build. So
 * a site that can't start fails here, and not when it is deployed. `warn` hears what stops nothing.
 */
export async function describeBuild(output: string, warn: (line: string) => void) {
  const bundle = bundleOf(output);
  const files = await readdir(bundle, { recursive: true, withFileTypes: true });
  const modules = Object.fromEntries(
    await Promise.all(
      files
        .filter((file) => file.isFile() && file.name.endsWith(".js"))
        .map(async ({ parentPath, name }) => {
          const path = join(parentPath, name);
          const contents = await readFile(path, "utf8");
          return [relative(bundle, path), { type: "esm" as const, contents }] as const;
        }),
    ),
  );
  const miniflare = new Miniflare({
    cf: false,
    workers: [
      {
        config: {
          name: "site",
          ...workerCompatibility,
          manifest: { mainModule: "index.js", modules },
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
    const mistakes = checkTexts(definition, texts);
    if (mistakes.length) throw new Error(mistakes.join("\n"));
    untranslatedTexts(definition, texts).forEach(warn);
    await writeFile(join(output, "definition.json"), `${answer}\n`);
  } finally {
    await miniflare.dispose();
  }
}
