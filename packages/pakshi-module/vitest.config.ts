import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

import { workerTests } from "@repo/testing/workers";
import { defineConfig, type Plugin } from "vitest/config";

const guide = resolve(import.meta.dirname, "../../docs/extensions.mdx");

/** Lets a test import a file out of the guide, so that what the guide shows is what was tested. */
const filesOfGuide: Plugin = {
  name: "files-of-the-guide",
  enforce: "pre",
  resolveId: (name) => (name.startsWith("guide:") ? `/${name}.ts` : null),
  async load(id) {
    const [, file] = /^\/guide:(.+\.ts)$/u.exec(id) ?? [];
    if (file === undefined) return null;
    const samples = (await readFile(guide, "utf8")).split("```");
    const sample = samples.find(
      (text) => text.startsWith("ts title=") && text.includes(`/${file}"\n`),
    );
    if (sample === undefined) throw new Error(`docs/extensions.mdx has no ${file}.`);
    return sample.slice(sample.indexOf("\n"));
  },
};

const engine = workerTests({ miniflare: { r2Buckets: ["FILES"] } });

export default defineConfig({
  test: {
    projects: [
      {
        plugins: [filesOfGuide],
        test: { name: "package", include: ["tests/*.test.ts", "tests/promise/*.test.ts"] },
      },
      { ...engine, plugins: [filesOfGuide, ...(engine.plugins ?? [])] },
    ],
  },
});
