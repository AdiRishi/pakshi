import { execFile } from "node:child_process";
import { glob, readFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";

import type { Project } from "./write-project.ts";

const run = promisify(execFile);

/**
 * Builds the site of a guide with a block. Without the link to the stylesheet everything compiles, and
 * the block has no look.
 */
export async function checkBuild({
  folder,
  name,
  usesBlocks,
}: Project): Promise<readonly string[]> {
  if (!usesBlocks) return [];
  try {
    await run("vite", ["build"], { cwd: folder });
  } catch (error) {
    return [`docs/${name}.mdx\nIts site doesn't build. ${String(error)}`];
  }
  const files = await Array.fromAsync(glob("{dist,.cloudflare}/**/*.css", { cwd: folder }));
  const styles = await Promise.all(files.map((file) => readFile(join(folder, file), "utf8")));
  return styles.some((css) => css.includes("[data-block]"))
    ? []
    : [`docs/${name}.mdx\nIts built site has no styles for the block.`];
}
