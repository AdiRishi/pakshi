import { execFileSync } from "node:child_process";
import { access, readFile } from "node:fs/promises";
import { dirname, extname, join } from "node:path";

const extensions = new Map([
  ["ts", [".ts"]],
  ["tsx", [".tsx"]],
  ["typescript", [".ts", ".tsx"]],
  ["typescriptreact", [".tsx"]],
  ["css", [".css"]],
  ["json", [".json"]],
  ["text", [".csv"]],
]);

export interface Sample {
  readonly page: string;
  readonly line: number;
  readonly code: string;
}

const localLink = /\]\((\.\/[^)#]+|node_modules\/pakshi\/[^)#]+)(?:#[^)]*)?\)/gu;

async function checkLinks(page: string, installed: string, lines: string[]) {
  for (const [index, line] of lines.entries()) {
    for (const [, link] of line.matchAll(localLink)) {
      if (!link) continue;
      const target = link.startsWith("./")
        ? join(dirname(page), link)
        : link.replace("node_modules/pakshi", installed);
      try {
        await access(target);
      } catch (cause) {
        throw new Error(`${page}:${index + 1} cannot resolve ${link}`, { cause });
      }
    }
  }
}

const marker = /^\s*(`{3,}|~{3,})/u;

function* blocks(page: string, lines: string[]) {
  for (let index = 0; index < lines.length; index++) {
    const opening = lines[index]?.trim() ?? "";
    const fence = marker.exec(opening)?.[1];
    if (!fence) continue;
    const line = index + 1;
    const at = `${page}:${line}`;
    const info = opening.slice(fence.length).trim();
    const [, tag, file] = /^(\w+)(?:\s+title="([^"]+)")?$/u.exec(info) ?? [];
    if (!tag) throw new Error(`${at} invalid code fence: ${opening}`);
    index++;
    while (index < lines.length && !marker.test(lines[index] ?? "")) index++;
    const end = lines[index]?.trim();
    if (!end?.startsWith(fence) || !/^(`+|~+)$/u.test(end))
      throw new Error(`${at} unclosed ${tag} sample.`);
    const code = lines.slice(line, index).join("\n") + "\n";
    if (!code.trim()) throw new Error(`${at} empty ${tag} sample.`);
    yield { at, line, language: tag.toLowerCase(), file, code, info };
  }
}

export async function readGuide(page: string, installed: string) {
  const lines = (await readFile(page, "utf8")).split(/\r?\n/u);
  await checkLinks(page, installed, lines);
  const files = new Map<string, Sample>();
  for (const { at, line, language, file, code, info } of blocks(page, lines)) {
    if (language === "text" && !file && /^https?:\/\/\S+$/u.test(code.trim())) continue;
    try {
      if (language === "sh" && !file) {
        execFileSync("sh", ["-n"], { input: code, stdio: "pipe" });
        continue;
      }
      if (language === "json") JSON.parse(code);
    } catch (cause) {
      throw new Error(`${at} invalid ${info} sample.`, { cause });
    }
    if (
      !file ||
      !extensions.get(language)?.includes(extname(file)) ||
      !/^(?:[\w$-][\w$.-]*\/)*[\w$-][\w$.-]*$/u.test(file) ||
      /\.(?:d|gen)\.ts$/u.test(file)
    )
      throw new Error(`${at} unsupported language or file name: ${info}`);
    if (files.has(file)) throw new Error(`${at} duplicate sample for ${file}.`);
    files.set(file, { page, line, code });
  }
  return files;
}
