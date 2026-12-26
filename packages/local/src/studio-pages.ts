import { createRequire } from "node:module";
import { join } from "node:path";

import type { SiteDefinition } from "@repo/definition";
import { build } from "vite";

import { guardBrowser } from "./browser-guard.ts";
import { noServerFilesAsText } from "./server-files.ts";

/** The frame supplies React, including the runtime that compiles JSX. */
const globals = { react: "React", "react/jsx-runtime": "jsxRuntime" };

async function bundle(root: string, file: string) {
  const built = await build({
    root,
    configFile: false,
    logLevel: "error",
    oxc: { jsx: { development: false } },
    define: { "process.env.NODE_ENV": '"production"' },
    plugins: [guardBrowser(), noServerFilesAsText()],
    build: {
      target: "es2024",
      write: false,
      lib: { entry: file, formats: ["iife"], name: "pakshiPage" },
      rolldownOptions: {
        external: Object.keys(globals),
        output: { globals, codeSplitting: false, exports: "default" },
      },
    },
  });
  const [output] = [built].flat();
  const files = output && "output" in output ? output.output : [];
  const [chunk] = files;
  if (chunk?.type !== "chunk") throw new Error(`Vite didn't build the Studio page in ${file}.`);
  const css = files
    .flatMap((one) => {
      if (one.type !== "asset" || !one.fileName.endsWith(".css")) return [];
      return typeof one.source === "string" ? one.source : new TextDecoder().decode(one.source);
    })
    .join("\n");
  const code = css
    ? `document.head.append(Object.assign(document.createElement("style"), { textContent: ${JSON.stringify(css)} }));\n${chunk.code}`
    : chunk.code;
  return { code, sources: chunk.moduleIds.filter((id) => !id.startsWith("\0")) };
}

/** Each page runs alone. Another page's code never receives this page's channel. */
export async function studioPages(root: string, { modules = {}, handlers }: SiteDefinition) {
  const files = new Map<string, string>();
  const require = createRequire(join(root, "src/"));
  for (const { name } of handlers.pages ?? []) {
    const [id, key] = name.split("/");
    if (key === undefined) {
      files.set(name, join(root, "src/studio", `${name}.tsx`));
      continue;
    }
    const module = Object.values(modules).find((one) => one.id === id);
    if (!module) throw new Error(`There is no module for the Studio page "${name}".`);
    files.set(name, require.resolve(`${module.package}/studio/${key}`));
  }
  const pages: [string, string][] = [];
  const sources = [];
  for (const [name, file] of files) {
    const built = await bundle(root, file);
    pages.push([name, built.code]);
    sources.push(...built.sources);
  }
  return { pages, sources };
}
