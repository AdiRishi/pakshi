import { copyFile, mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { gzipSync } from "node:zlib";

import { parse } from "postcss";
import { build } from "vite";
import { expect, it, onTestFinished } from "vitest";

const shipped = resolve(import.meta.dirname, "../../dist/blocks");
const temp = await realpath(tmpdir());
const blocks: Readonly<Record<string, { readonly files: readonly string[] }>> = JSON.parse(
  await readFile(join(shipped, "blocks.json"), "utf8"),
);

/** Copies a block as a site gets it, and builds that alone. What the site has anyway stays outside. */
async function sizeOf(files: readonly string[]) {
  const folder = await mkdtemp(join(temp, "pakshi-block-"));
  onTestFinished(() => rm(folder, { recursive: true }));
  for (const file of files) await copyFile(join(shipped, file), join(folder, file));
  const [entry = ""] = files;
  const built = await build({
    configFile: false,
    logLevel: "error",
    root: folder,
    oxc: { jsx: { development: false } },
    build: {
      write: false,
      lib: { entry: join(folder, entry), formats: ["es"] },
      rolldownOptions: {
        // Rolldown writes real paths relative to cwd in bundle comments. On macOS, /var is a symlink.
        cwd: folder,
        external: /^(?:(?:react|react-dom|@tanstack\/.+|pakshi)(?:\/|$)|\.\.\/site$)/u,
      },
    },
  });
  const [bundle] = [built].flat();
  if (!bundle || !("output" in bundle)) throw new Error("Vite built nothing.");
  const code = bundle.output.map((file) => (file.type === "chunk" ? file.code : "")).join("");
  return gzipSync(code).length / 1024;
}

/** The checkout asks for a company in any country. */
const mostKilobytes = new Map([["checkout", 7]]);

it.each(Object.entries(blocks))(
  "brings every file that %s needs, within its size limit",
  async (name, { files }) => {
    expect(files).toContain(`${name}.css`);
    const css = await readFile(join(shipped, `${name}.css`), "utf8");
    expect(parse(css).nodes.length).toBeGreaterThan(0);
    expect(await sizeOf(files)).toBeLessThan(mostKilobytes.get(name) ?? 5);
  },
);
