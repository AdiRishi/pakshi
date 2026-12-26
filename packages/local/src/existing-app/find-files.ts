import { glob, readFile } from "node:fs/promises";
import { dirname, join } from "node:path";

import { textsOfRuntime } from "../bundled-runtime.ts";

const findFiles = async (root: string, pattern: string) =>
  (await Array.fromAsync(glob(pattern, { cwd: join(root, "src") })))
    .map((file) => file.replaceAll("\\", "/"))
    .toSorted();
const isTest = /\.(?:test|spec|d)\.\w+$/u;

/** Whether this names `src/site.ts`, by a relative path or by an alias of the app. */
function isSite(from: string, file: string) {
  const path = from.startsWith(".") ? join(dirname(file), from).replaceAll("\\", "/") : from;
  return (from.startsWith(".") ? /^site(?:\.[jt]s)?$/u : /\/site(?:\.[jt]s)?$/u).test(path);
}
const importsSite = (code: string, file: string) =>
  code
    .matchAll(/^\s*import\s+(?!type\b)[^"';]*\bfrom\s*["']([^"']+)["']/gmu)
    .some(([, from = ""]) => isSite(from, file));
/** It names the file in another way, or calls something as `site.on("form.submitted", ...)` does. */
const looksLikeHandler = (code: string, file: string) =>
  code.matchAll(/["']([^"'\s]+)["']/gu).some(([, text = ""]) => isSite(text, file)) ||
  /\.\s*(?:on\(\s*["'][a-z]+\.\w+["']|(?:job|action|report|webhook|workflow)\(\s*["'])/u.test(code);

/**
 * The files in `src/handlers` of an app that are for Pakshi. An app can have a folder with this name
 * that has nothing to do with Pakshi, and running a file of it could do anything. Whoever adds a handler
 * imports the site. `leftOut` looks as if it did so in another way, and nobody would hear of it.
 */
export async function handlersOfApp(root: string) {
  const files = await findFiles(root, "handlers/**/*.{js,jsx,mjs,mts,ts,tsx}");
  const read = async (file: string) =>
    [file, await readFile(join(root, "src", file), "utf8")] as const;
  const all = await Promise.all(files.filter((file) => !isTest.test(file)).map(read));
  const [handlers, others] = [true, false].map((isTheirs) =>
    all.filter(([file, code]) => importsSite(code, file) === isTheirs),
  );
  return {
    handlers: (handlers ?? []).map(([file]) => file),
    leftOut: (others ?? [])
      .filter(([file, code]) => looksLikeHandler(code, file))
      .map(([file]) => `src/${file}`),
  };
}

/** The same for texts: a file of the app's own has no name of a sentence of Pakshi in it. */
export async function textsOfApp(root: string) {
  const [files, ours] = await Promise.all([findFiles(root, "texts/*.json"), textsOfRuntime()]);
  const names = Object.keys(ours).map((name) => JSON.stringify(name));
  const hasSome = async (file: string) => {
    const code = await readFile(join(root, "src", file), "utf8");
    return names.some((name) => code.includes(name));
  };
  const kept = await Promise.all(files.map(hasSome));
  return files.filter((_, at) => kept[at]);
}

export const sayLeftOut = (files: readonly string[]) =>
  files.length
    ? `Pakshi doesn't load ${files.join(" and ")}, because nothing there imports the site from src/site.ts. If it has a handler for Pakshi, write import { site } from "../site" in it.`
    : null;
