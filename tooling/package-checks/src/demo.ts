import { mkdtempDisposable } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

import { installPreview } from "./preview.ts";

const examples = ["weekend-walks", "repair-shop", "starter"];
const [example = "weekend-walks", ...extra] = process.argv.slice(2);
if (!examples.includes(example) || extra.length) {
  process.stderr.write(`Usage: pnpm demo [${examples.join("|")}]\n`);
  process.exitCode = example === "--help" ? 0 : 1;
} else {
  let stopped = false;
  function stop() {
    stopped = true;
  }
  const signals = ["SIGINT", "SIGTERM", "SIGHUP"] as const;
  for (const signal of signals) process.on(signal, stop);
  try {
    await using directory = await mkdtempDisposable(join(tmpdir(), "pakshi-demo-"));
    const site = join(directory.path, example);
    process.stdout.write(`Preparing a disposable site in ${site}\n`);
    const create = await installPreview(directory.path);
    if (!stopped) await create(site, example);
    if (!stopped) await import(pathToFileURL(join(site, "scripts/demo.ts")).href);
  } catch (error) {
    if (!stopped) throw error;
  } finally {
    for (const signal of signals) process.off(signal, stop);
  }
}
