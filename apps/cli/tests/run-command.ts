import { execFile } from "node:child_process";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { type SiteDefinition, siteFormat } from "@repo/definition";
import { addedModulesFile, noAddedModules } from "@repo/definition/hosting";
import type { TestContext } from "vitest";

export type OnFinish = TestContext["onTestFinished"];

const program = fileURLToPath(new URL("../dist/index.js", import.meta.url));

/** A new folder, in which `pakshi` runs the built command, without a way to sign in. */
export async function openFolder(onTestFinished: OnFinish, env: NodeJS.ProcessEnv = {}) {
  const folder = await mkdtemp(join(tmpdir(), "pakshi-cli-"));
  onTestFinished(() => rm(folder, { recursive: true }));
  return {
    path: folder,
    write: async (name: string, content: string | Uint8Array) => {
      await mkdir(dirname(join(folder, name)), { recursive: true });
      await writeFile(join(folder, name), content);
    },
    read: (name: string) => readFile(join(folder, name), "utf8"),
    pakshi: (...args: readonly string[]) =>
      new Promise<{ code: number | null; stdout: string; stderr: string }>((resolve) => {
        const child = execFile(
          process.execPath,
          [program, ...args],
          { cwd: folder, env: { PATH: folder, HOME: folder, ...env } },
          (_, stdout, stderr) => resolve({ code: child.exitCode, stdout, stderr }),
        );
        onTestFinished(async () => {
          if (child.exitCode !== null || child.signalCode !== null) return;
          const closed = once(child, "close");
          child.kill();
          await closed;
        });
        child.stdin?.end();
      }),
  };
}

export async function writeBuildScript(
  folder: Awaited<ReturnType<typeof openFolder>>,
  script: string,
) {
  await folder.write(
    "package.json",
    JSON.stringify({
      dependencies: { pakshi: "1.0.0" },
      scripts: { build: `"${process.execPath}" build.mjs` },
    }),
  );
  await folder.write("build.mjs", script);
}

export async function writeBuild(
  folder: Awaited<ReturnType<typeof openFolder>>,
  collections: SiteDefinition["collections"] = {},
) {
  const output = ".cloudflare/output/v1";
  const files = {
    "definition.json": JSON.stringify({
      format: siteFormat,
      name: "School",
      timeZone: "Australia/Sydney",
      languages: ["en"],
      collections,
      pages: {},
      secrets: [],
      handlers: { events: [], jobs: [], actions: [], reports: [], workflows: [] },
    }),
    [addedModulesFile]: noAddedModules,
    "workers/default/worker.config.json": JSON.stringify({
      compatibilityDate: "2026-12-01",
      manifest: { mainModule: "index.js" },
    }),
    "workers/default/bundle/index.js": "export default {}",
    "workers/default/assets/index.html": "School",
  };
  for (const [path, text] of Object.entries(files)) await folder.write(`${output}/${path}`, text);
}
