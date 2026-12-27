import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempDisposableSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
} from "node:fs";
import { join } from "node:path";

// Turbo restores files over dist. A missing export could otherwise resolve to an older build.
function checkExports(directory: string) {
  const manifest: { exports: Record<string, string> } = JSON.parse(
    readFileSync("package.json", "utf8"),
  );
  for (const [name, target] of Object.entries(manifest.exports)) {
    if (!target.startsWith("./dist/")) continue;
    const file = join(directory, target.slice("./dist/".length));
    if (!statSync(file, { throwIfNoEntry: false })?.isFile())
      throw new Error(`Export ${name} points to ${target}, but TypeScript didn't emit it.`);
  }
}

// Readers can still be importing dist while another command rebuilds this package.
function publish(source: string, destination: string) {
  mkdirSync(destination, { recursive: true });
  const obsolete = new Set(readdirSync(destination));
  for (const file of readdirSync(source, { withFileTypes: true })) {
    obsolete.delete(file.name);
    const from = join(source, file.name);
    const to = join(destination, file.name);
    if (file.isDirectory()) publish(from, to);
    else renameSync(from, to);
  }
  for (const name of obsolete) rmSync(join(destination, name), { recursive: true, force: true });
}

// Keep the same depth as dist so both kinds of source map still point to src.
using output = mkdtempDisposableSync(".dist-");
const compiler = spawnSync("tsc", ["--outDir", output.path], { stdio: "inherit" });
if (compiler.error) throw compiler.error;
if (compiler.status === 0) {
  checkExports(output.path);
  publish(output.path, "dist");
} else process.exitCode = compiler.status ?? 1;
