import type { R2Bucket } from "@cloudflare/workers-types";
import { nights } from "@repo/definition/hosting";
import type { FileAccounting } from "@repo/files/runtime";
import { writeLine } from "@repo/module/log";
import type { SiteStorage } from "@repo/module/runtime";
import { type HostedStorage, recordInventory } from "@repo/module/usage";

import { type Bound, isStandalone } from "./bindings.ts";

async function originals(bucket: R2Bucket, host?: HostedStorage) {
  const prefix = "files/";
  let cursor: string | undefined;
  let after = "";
  let revision = await host?.revision();
  let stored = 0;
  let variants = 0;
  do {
    const page = await bucket.list({ prefix, limit: 250, ...(cursor && { cursor }) });
    const files = [];
    for (const { key, size } of page.objects) {
      const id = key.slice(prefix.length);
      if (id.includes("/")) variants += size;
      else {
        files.push({ id, bytes: size });
        stored += size;
      }
    }
    cursor = page.truncated ? page.cursor : undefined;
    if (host && revision !== undefined) {
      const through = cursor ? (page.objects.at(-1)?.key.slice(prefix.length) ?? after) : null;
      const next = await host.reconcile({ revision, after, through, files });
      if (next === null) return null;
      revision = next;
      after = through ?? "";
    }
  } while (cursor);
  return { stored, variants };
}

async function backupBytes(bucket: R2Bucket) {
  let bytes = 0;
  let cursor: string | undefined;
  do {
    const page = await bucket.list({ prefix: nights, ...(cursor && { cursor }) });
    for (const { size } of page.objects) bytes += size;
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return bytes;
}

export function fileAccounting(bound: Bound): FileAccounting | undefined {
  const { FILES: bucket, HOSTED_STORAGE: host } = bound;
  if (!host && !bound.DEPLOYERS && !bound.CANDIDATE && bound.SIMULATED !== "preview") return;
  return {
    async reserve(id, bytes) {
      if (!host) return "unavailable";
      const decision = await host.reserve(id, bytes);
      if (decision !== "inventory") return decision;
      // A competing writer can finish inventory and invalidate our page before we reserve.
      await originals(bucket, host);
      return host.reserve(id, bytes);
    },
    async retain(id, bytes) {
      await host?.retain(id, bytes);
    },
    async release(ids) {
      await host?.release(ids);
    },
  };
}

export async function measureStorage(bound: Bound, { sql }: SiteStorage, at: number) {
  const { FILES: bucket, HOSTED_STORAGE: host } = bound;
  if (!host && !isStandalone(bound)) return;
  try {
    const totals = await originals(bucket, host);
    if (!totals) return;
    const { stored, variants } = totals;
    const backups = await backupBytes(bucket);
    const database = sql.databaseSize;
    if (host) await host.observe({ variants, backups, database });
    else {
      const { reserved } = sql
        .exec<{ reserved: number }>("SELECT coalesce(sum(bytes), 0) AS reserved FROM files_uploads")
        .one();
      recordInventory(sql, at, {
        "files.stored": stored,
        "files.reserved": reserved,
        "files.variants": variants,
        "backups.stored": backups,
        "database.stored": database,
      });
    }
  } catch {
    writeLine("warn", { what: "Could not refresh the storage inventory", request: null });
  }
}
