import { ownFolder } from "../deployment-api/deployers.ts";

export const nights = `${ownFolder}backups/`;
export const erasedAccounts = `${ownFolder}erased/`;
export const snapshotPrefix = "pakshi_snapshot_";
export const backupClass = "NightlyBackup";

export const quoted = (name: string) => `"${name.replaceAll('"', '""')}"`;

/** Everything that doesn't belong to Cloudflare or SQLite. */
export const readSchemaSql = `SELECT type, name, sql FROM sqlite_schema WHERE sql IS NOT NULL
  AND name NOT LIKE '\\_cf\\_%' ESCAPE '\\' AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\'
  ORDER BY type, name`;

export const fileBatch = 100;

export interface Night {
  readonly day: string;
  readonly id: string;
}

export type BackupAction =
  | { kind: "expire" | "begin" | "close" }
  | { kind: "records" | "files"; page: number }
  | { kind: "publish"; pages: number; files: number };

/** Only page counts cross the Workflow boundary. The site's data stays in its bucket. */
export async function copyNight(run: (name: string, action: BackupAction) => Promise<number>) {
  let expired = 0;
  while (await run(`Expire ${expired}`, { kind: "expire" })) expired++;
  let files = 0;
  let page = 0;
  try {
    files = await run("Take snapshot", { kind: "begin" });
    let more;
    do {
      more = await run(`Records ${page}`, { kind: "records", page });
      page++;
    } while (more);
  } finally {
    await run("Close snapshot", { kind: "close" });
  }
  for (let n = 0; n * fileBatch < files; n++) await run(`Files ${n}`, { kind: "files", page: n });
  await run("Publish", { kind: "publish", pages: page, files });
}
