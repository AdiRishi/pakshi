import { spawn } from "node:child_process";
import { once } from "node:events";
import { join } from "node:path";
import { text } from "node:stream/consumers";

import type { Project } from "./write-project.ts";

/** Everything that the compiler has to say about a folder. */
async function compile(folder: string) {
  const compiler = spawn("tsc", ["-p", folder, "--pretty", "false"], {
    cwd: folder,
    stdio: ["ignore", "pipe", "inherit"],
  });
  const [output] = await Promise.all([text(compiler.stdout), once(compiler, "exit")]);
  return output;
}

/** One text for each file that the compiler has something to say about. */
function byFile(output: string) {
  const files = new Map<string, string>();
  for (const message of output.split(/^(?=\S)/mu)) {
    const [, file] = /^(.+?)\(\d+,\d+\): error/u.exec(message) ?? [];
    if (file !== undefined) files.set(file, (files.get(file) ?? "") + message);
    else if (message.trim()) files.set("", message);
  }
  return files;
}

/** What is wrong with the samples of one page. A sample with a mistake has to fail as it says. */
export async function checkTypes({ folder, name, lines }: Project): Promise<readonly string[]> {
  const [ofFiles, ofLines] = await Promise.all([
    compile(folder),
    lines.size ? compile(join(folder, "lines")) : "",
  ]);
  const found = byFile(ofLines);
  const problems = [...lines].flatMap(([file, { code, mistake }]) => {
    const said = found.get(file);
    found.delete(file);
    if (mistake === null) return said === undefined ? [] : [`${said}\n${code}`];
    if (said?.includes(mistake)) return [];
    return [
      `The compiler doesn't say "${mistake}" about this. It says: ${said ?? "nothing"}\n${code}`,
    ];
  });
  return [ofFiles, ...problems, ...found.values()]
    .filter((problem) => problem !== "")
    .map((problem) => `docs/${name}.mdx\n${problem}`);
}
