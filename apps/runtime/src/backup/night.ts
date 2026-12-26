import type { DurableObjectStorage, R2Bucket } from "@cloudflare/workers-types";
import {
  type BackupAction,
  keptNights,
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

const oneDay = 86_400_000;

async function expire(bucket: R2Bucket, day: string) {
  const before =
    nights + new Date(Date.parse(day) - (keptNights - 1) * oneDay).toISOString().slice(0, 10);
  const { objects, truncated } = await bucket.list({ prefix: nights });
  const keys = objects.map((file) => file.key).filter((key) => key < before);
  if (keys.length) await bucket.delete(keys);
  return Number(truncated && keys.length === objects.length);
}

/** A list request checks up to a thousand objects without reading their contents. */
async function missingFiles(bucket: R2Bucket, files: ReturnType<typeof wantedFiles>) {
  const left = new Map(files.map(({ key, bytes }) => [key, bytes]));
  const folders = new Set(files.map(({ key }) => key.slice(0, key.indexOf("/") + 1)));
  for (const prefix of folders) {
    if (prefix === ownFolder) throw new Error("A private Pakshi file cannot belong to a backup.");
    let cursor: string | undefined;
    do {
      const listed = await bucket.list({ prefix, ...(cursor && { cursor }) });
      for (const { key, size } of listed.objects) if (left.get(key) === size) left.delete(key);
      cursor = listed.truncated ? listed.cursor : undefined;
    } while (cursor);
  }
  return [...left.keys()];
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
      const missing = await missingFiles(bucket, files);
      const header = { ...aboutVersion(version), ...db, release, takenAt, files, missing };
      await bucket.put(folder + "database.json", JSON.stringify(header));
      return missing.length;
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
    case "publish": {
      const { pages, missing } = action;
      const marker = await bucket.put(nights + day + ".json", JSON.stringify({ id, pages }), {});
      const at = marker.uploaded.getTime();
      storage.sql.exec(
        `UPDATE pakshi_backups SET completed = ?, missing_since=CASE WHEN ? > 0 THEN coalesce(missing_since,?) END`,
        at,
        missing,
        at,
      );
      return 0;
    }
  }
}
