import type { DurableObjectStorage, R2Bucket } from "@cloudflare/workers-types";
import {
  type BackupAction,
  fileBatch,
  type Night,
  nights,
  ownFolder,
} from "@repo/definition/hosting";

import { backupRules, modules } from "../modules.ts";
import { copyPage, discardSnapshot, startSnapshot } from "./snapshot.ts";

export const aboutVersion = (version: string) => ({
  version,
  migrations: Object.fromEntries(modules.map(({ id, migrations }) => [id, migrations.length])),
  rules: backupRules,
});

export const wantedFiles = (storage: DurableObjectStorage) =>
  backupRules.files.flatMap((sql) =>
    Array.from(storage.sql.exec(sql).raw<[string, number]>(), ([key, bytes]) => ({ key, bytes })),
  );

const keep = 7;
const oneDay = 86_400_000;

async function expire(bucket: R2Bucket, day: string) {
  const before =
    nights + new Date(Date.parse(day) - (keep - 1) * oneDay).toISOString().slice(0, 10);
  const { objects, truncated } = await bucket.list({ prefix: nights });
  const keys = objects.map((file) => file.key).filter((key) => key < before);
  if (keys.length) await bucket.delete(keys);
  return Number(truncated && keys.length === objects.length);
}

interface FileSize {
  key: string;
  bytes: number;
}

async function filesOf(bucket: R2Bucket, folder: string, page: number) {
  const inventory = await bucket.get(folder + "inventory/" + page);
  if (!inventory) throw new Error("The file list is missing.");
  const files = await inventory.json<FileSize[]>();
  for (let i = 0; i < files.length; i += 3)
    await Promise.all(
      files.slice(i, i + 3).map(async ({ key, bytes }) => {
        if (key.startsWith(ownFolder)) throw new Error("A private Pakshi file can't be copied.");
        const file = await bucket.get(key);
        if (!file || file.size !== bytes)
          throw new Error("A file is missing or has the wrong size.");
        const written = await bucket.put(folder + "files/" + key, file.body, {});
        if (written.size !== bytes) throw new Error("A file didn't arrive whole.");
      }),
    );
}

/** Runs inside the site's object. A retry resumes from the last page saved in R2. */
export async function backUpNight(
  storage: DurableObjectStorage,
  bucket: R2Bucket,
  version: string,
  { day, id }: Night,
  action: BackupAction,
) {
  const folder = `${nights}${day}/${id}/`;
  switch (action.kind) {
    case "expire":
      return expire(bucket, day);
    case "begin": {
      const { number: release } = storage.sql
        .exec<{ number: number }>(
          `SELECT number FROM pakshi_releases WHERE live_at IS NOT NULL ORDER BY live_at DESC, number DESC LIMIT 1`,
        )
        .one();
      const takenAt = Date.now();
      const db = startSnapshot(storage, id, backupRules.without);
      const files = wantedFiles(storage);
      const header = { ...aboutVersion(version), ...db, release, takenAt };
      await bucket.put(folder + "database.json", JSON.stringify(header));
      for (let i = 0; i < files.length; i += fileBatch)
        await bucket.put(
          folder + "inventory/" + i / fileBatch,
          JSON.stringify(files.slice(i, i + fileBatch)),
        );
      return files.length;
    }
    case "records":
      return Number(
        !(await copyPage(storage, id, action.page, async (body) => {
          await bucket.put(folder + "records/" + action.page, body);
        })),
      );
    case "close":
      discardSnapshot(storage, id);
      return 0;
    case "files":
      await filesOf(bucket, folder, action.page);
      return 0;
    case "publish": {
      const { pages, files } = action;
      const marker = await bucket.put(
        nights + day + ".json",
        JSON.stringify({ id, pages, files }),
        {},
      );
      storage.sql.exec("UPDATE pakshi_backups SET completed = ?", marker.uploaded.getTime());
      return 0;
    }
  }
}
