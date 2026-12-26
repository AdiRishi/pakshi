import { randomBytes } from "node:crypto";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";

import type { SiteDefinition } from "@repo/definition";
import { menusWithoutLanguage } from "@repo/definition/check";
import { workerCompatibility } from "@repo/definition/hosting";
import { checkTexts, untranslatedTexts } from "@repo/definition/texts";
import { Miniflare, Response as WorkerResponse } from "miniflare";

import { builtWorker } from "./built.ts";
import { textsOfRuntime } from "./bundled-runtime.ts";

const secret = randomBytes(32).toString("hex");

/**
 * Starts a site that was just built, asks it for its definition, and writes that beside the build. So
 * a site that can't start fails here, and not when it is deployed. `warn` hears what stops nothing.
 */
export async function describeBuild(output: string, warn: (line: string) => void) {
  const miniflare = new Miniflare({
    cf: false,
    workers: [
      {
        config: {
          name: "site",
          ...workerCompatibility,
          manifest: await builtWorker(output),
          env: {
            PAKSHI_SECRET: { type: "text", value: secret },
            PAKSHI: {
              type: "fetcher",
              handler: () => new WorkerResponse("The site is only being built.", { status: 503 }),
            },
          },
        },
      },
    ],
  });
  // Miniflare prints the site's own error, and then fails with one that blames the configuration.
  await miniflare.ready.catch(() => {
    throw new Error("The site was built, but it can't start. The error above says why.");
  });
  try {
    const worker = await miniflare.getWorker("site");
    const response = await worker.fetch("https://site/pakshi/definition", {
      headers: { Authorization: `Bearer ${secret}` },
    });
    const answer = await response.text();
    if (!response.ok) throw new Error(`The site was built, but it can't start. ${answer}`);
    const definition: SiteDefinition = JSON.parse(answer);
    const texts = await textsOfRuntime();
    const mistakes = checkTexts(definition, texts);
    if (mistakes.length) throw new Error(mistakes.join("\n"));
    [...untranslatedTexts(definition, texts), ...menusWithoutLanguage(definition)].forEach(warn);
    await writeFile(join(output, "definition.json"), `${answer}\n`);
  } finally {
    await miniflare.dispose();
  }
}
