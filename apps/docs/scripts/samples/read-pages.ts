import { readdir, readFile } from "node:fs/promises";
import { join, parse } from "node:path";

export interface Sample {
  readonly code: string;
  /** Anything but TypeScript counts only as a whole file. */
  readonly language: "ts" | "tsx" | "css" | "json";
  /** The path of the file that it is, or `null` for a few lines out of one. */
  readonly title: string | null;
  /** What the compiler says about it, for a sample that shows a mistake. */
  readonly mistake: string | null;
}

export interface Page {
  readonly name: string;
  readonly samples: readonly Sample[];
}

const fence = /^```(tsx?|(?:css|json)(?= title=))(?: (.*))?\n([\s\S]*?)^```$/gmu;
const comment = /^\s*\/\/ Error: (.+)$/mu;

function readSamples(text: string): Sample[] {
  return Array.from(text.matchAll(fence), ([, language, info = "", code = ""]) => ({
    code,
    language: language === "tsx" || language === "css" || language === "json" ? language : "ts",
    title: /title="([^"]+)"/u.exec(info)?.[1] ?? null,
    mistake: comment.exec(code)?.[1] ?? null,
  }));
}

export const readPage = async (file: string): Promise<Page> => ({
  name: parse(file).name,
  samples: readSamples(await readFile(file, "utf8")),
});

/** Every page of the docs, with the TypeScript in it. */
export async function readPages(folder: string): Promise<readonly Page[]> {
  const files = (await readdir(folder)).filter((file) => file.endsWith(".mdx"));
  return Promise.all(files.map((file) => readPage(join(folder, file))));
}
