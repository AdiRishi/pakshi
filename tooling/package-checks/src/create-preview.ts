import { execFileSync } from "node:child_process";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { installPreview } from "./preview.ts";

const directory = await mkdtemp(join(tmpdir(), "pakshi-preview-"));
const preview = await installPreview(directory);
const site = join(directory, "weekend-walks");
execFileSync(preview.create, [site, "--no-install"], { cwd: directory, stdio: "inherit" });
await preview.install(site);
console.log(`\ncd "${site}"\npnpm dev --owner owner@example.com`);
