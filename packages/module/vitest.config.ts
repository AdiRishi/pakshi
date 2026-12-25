import { readFile } from "node:fs/promises";
import { stripTypeScriptTypes } from "node:module";
import { resolve } from "node:path";

import { workerTests } from "@repo/testing/workers";
import { defineConfig, type Plugin } from "vitest/config";

const guide = resolve(import.meta.dirname, "../../docs/extensions.mdx");

/** Lets a test import a file out of the guide, so that what the guide shows is what was tested. */
const filesOfGuide: Plugin = {
  name: "files-of-the-guide",
  enforce: "pre",
  resolveId: (name) => {
    const [, file] = /^guide:(.+)$/u.exec(name) ?? [];
    return file && `\0guide/${file}`;
  },
  async load(id) {
    if (!id.startsWith("\0guide/")) return null;
    const file = id.slice("\0guide/".length);
    const fence = new RegExp(`^\`\`\`ts title="[^"]*/${file}\\.ts"\\n([\\s\\S]*?)^\`\`\`$`, "mu");
    const [, code] = fence.exec(await readFile(guide, "utf8")) ?? [];
    if (code === undefined) throw new Error(`docs/extensions.mdx has no ${file}.`);
    return stripTypeScriptTypes(code);
  },
};

const engine = workerTests({ miniflare: { d1Databases: ["DB"] } });

export default defineConfig({
  test: {
    projects: [
      { plugins: [filesOfGuide], test: { name: "package", include: ["tests/*.test.ts"] } },
      { ...engine, plugins: [filesOfGuide, ...(engine.plugins ?? [])] },
    ],
  },
});
