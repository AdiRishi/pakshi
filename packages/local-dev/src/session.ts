import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { DatabaseSync } from "node:sqlite";

export function startSession(resources: AsyncDisposableStack, fresh: boolean) {
  const runId = randomUUID();
  const session = mkdtempSync(join(tmpdir(), "pakshi-"));
  const cacheDir = resolve(".pakshi/vite", runId);
  const storage = fresh ? join(session, "data") : resolve(".pakshi/data");
  const registry = process.env.CLOUDFLARE_DEV_REGISTRY_PATH;
  process.env.CLOUDFLARE_DEV_REGISTRY_PATH = join(session, "registry");

  // Miniflare exits synchronously on SIGINT, before async disposal can run.
  function cleanup() {
    rmSync(session, { recursive: true, force: true });
    rmSync(cacheDir, { recursive: true, force: true });
  }
  process.once("exit", cleanup);
  resources.defer(() => {
    process.off("exit", cleanup);
    if (registry === undefined) delete process.env.CLOUDFLARE_DEV_REGISTRY_PATH;
    else process.env.CLOUDFLARE_DEV_REGISTRY_PATH = registry;
    cleanup();
  });

  if (!fresh) {
    mkdirSync(storage, { recursive: true, mode: 0o700 });
    // The OS releases SQLite's lock even if the launcher is killed.
    const lock = resources.use(new DatabaseSync(join(storage, "session.sqlite")));
    try {
      lock.exec("BEGIN EXCLUSIVE");
    } catch (error) {
      if (error instanceof Error && "errcode" in error && error.errcode === 5) {
        throw new Error(
          "A persistent session is already running. Use pakshi dev --fresh for a separate run.",
        );
      }
      throw error;
    }
  }

  return { storage, runId, cacheDir, headerFile: join(session, "staff-header") };
}

export function identifyBuild(runtimeSource: string, config: string) {
  const output = resolve(".cloudflare/output/v1");
  const hash = createHash("sha256").update(runtimeSource).update(config);
  const files = readdirSync(output, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => join(entry.parentPath, entry.name))
    .sort();
  for (const file of files) {
    hash.update(relative(output, file)).update(readFileSync(file));
  }
  return hash.digest("hex");
}
