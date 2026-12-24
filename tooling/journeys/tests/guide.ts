import { execFile } from "node:child_process";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);

interface Step {
  readonly path: string;
  /** The whole file, or the lines to change in one that exists. */
  readonly kind: "file" | "diff";
  readonly text: string;
}

/**
 * What `pakshi docs` prints for a guide: the packages to add, and the files to write. A page marks
 * the changes that only some sites need with a word after the title, and `variant` selects those.
 */
export async function readGuide(cwd: string, topic: string, variant = "") {
  const { stdout } = await run("pnpm", ["exec", "pakshi", "docs", topic], { cwd });
  const packages = [...stdout.matchAll(/^pnpm add (.+)$/gmu)].flatMap(
    ([, names]) => names?.split(" ") ?? [],
  );
  const steps = [...stdout.matchAll(/^```(\w+) title="([^"]+)" ?(\w*)\n(.*?)\n^```$/gmsu)].flatMap(
    ([, language, path = "", mark, text = ""]): Step[] =>
      mark === variant
        ? [{ path, kind: language === "diff" ? "diff" : "file", text: text + "\n" }]
        : [],
  );
  if (!steps.length) throw new Error(`The guide ${topic} has no files.`);
  return { packages, steps };
}

/** Changes the lines a diff shows. Each part between `@@` lines must match exactly once. */
function change(path: string, source: string, diff: string) {
  return diff.split(/^@@\n/mu).reduce((text, part) => {
    const lines = part.split("\n").slice(0, -1);
    const side = (mark: string) =>
      lines
        .filter((line) => !line.startsWith(mark))
        .map((line) => line.slice(1) + "\n")
        .join("");
    const [before, after] = [side("+"), side("-")];
    if (text.split(before).length !== 2)
      throw new Error(`The guide changes lines that ${path} does not have once:\n${before}`);
    return text.replace(before, () => after);
  }, source);
}

/** Does what the guide says and nothing else, without its check, which builds the whole site. */
export async function applyGuide(cwd: string, topic: string, variant?: string) {
  const { packages, steps } = await readGuide(cwd, topic, variant);
  if (packages.length) await run("pnpm", ["add", "--offline", ...packages], { cwd });
  for (const { path, kind, text } of steps) {
    const file = join(cwd, path);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(
      file,
      kind === "diff" ? change(path, await readFile(file, "utf8"), text) : text,
    );
  }
}

/** Does what the guide says and nothing else, then runs the check that it names. */
export async function followGuide(cwd: string, topic: string, variant?: string) {
  await applyGuide(cwd, topic, variant);
  await run("pnpm", ["check"], { cwd }).catch(({ stdout }: { stdout: string }) => {
    throw new Error(`The site fails its check after the guide ${topic}:\n${stdout}`);
  });
}
