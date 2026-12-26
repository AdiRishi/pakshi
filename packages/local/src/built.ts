import { readdir, readFile } from "node:fs/promises";
import { join, relative } from "node:path";

/** Vite's output for the site's Worker, as Cloudflare's Build Output describes it. */
const bundleOf = (output: string) => join(output, "workers/default/bundle");

/** The site's Worker from its build, for Miniflare. */
export async function builtWorker(output: string) {
  const bundle = bundleOf(output);
  const files = await readdir(bundle, { recursive: true, withFileTypes: true });
  const modules = await Promise.all(
    files
      .filter((file) => file.isFile() && file.name.endsWith(".js"))
      .map(async ({ parentPath, name }) => {
        const path = join(parentPath, name);
        const contents = await readFile(path, "utf8");
        return [relative(bundle, path), { type: "esm" as const, contents }] as const;
      }),
  );
  return { mainModule: "index.js", modules: Object.fromEntries(modules) };
}
