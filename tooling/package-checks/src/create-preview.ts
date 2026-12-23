import { execFileSync } from "node:child_process";
import { mkdtemp, mkdtempDisposable } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { parseArgs } from "node:util";

import { installPreview } from "./preview.ts";

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: { example: { type: "string", default: "starter" } },
});
if (positionals.length > 1)
  throw new Error("Usage: pnpm preview:local [directory] [--example name]");
const site = positionals[0]
  ? resolve(positionals[0])
  : await mkdtemp(resolve(tmpdir(), "pakshi-preview-"));
await using directory = await mkdtempDisposable(resolve(tmpdir(), "pakshi-packages-"));
const preview = await installPreview(directory.path);
execFileSync(preview.create, [site, "--no-install", "--example", values.example], {
  cwd: directory.path,
  stdio: "inherit",
});
await preview.install(site);
console.log(`\ncd "${site}"\npnpm dev --owner owner@example.com`);
