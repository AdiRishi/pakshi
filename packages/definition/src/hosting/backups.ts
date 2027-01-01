import { ownFolder } from "../deployment-api/deployers.ts";
import { day } from "../time/instants.ts";
import { sha256 } from "../values/secrets.ts";

export const nights = `${ownFolder}backups/`;
export const erasedAccounts = `${ownFolder}erased/`;
export const snapshotPrefix = "pakshi_snapshot_";
export const backupClass = "NightlyBackup";

export const quoted = (name: string) => `"${name.replaceAll('"', '""')}"`;

export const readMigrationsSql = `SELECT module, max(number) AS number FROM pakshi_migrations GROUP BY module`;

const live = `SELECT definition FROM pakshi_releases WHERE live_at IS NOT NULL
  ORDER BY live_at DESC, number DESC LIMIT 1`;

const declared = `WITH live AS (${live}), scopes AS (
  SELECT key AS collection, value ->> 'staffScope' AS name,
    value -> 'fields' -> (value ->> 'staffScope') AS field
  FROM live, json_each(definition, '$.collections') WHERE value ->> 'staffScope' IS NOT NULL
)`;

/** A full join exposes both missing and extra restrictions, even when no one holds a grant. */
export function readStaffScopesSql(hasBindings: boolean) {
  if (!hasBindings)
    return `${declared} SELECT json_object('collection', collection) AS entry FROM scopes`;
  return `${declared}
  SELECT json_object('collection', a.collection, 'key', a.key, 'directory', a.directory,
    'name', coalesce(s.field ->> 'renamedFrom', s.name),
    'records', r.revision, 'targets', d.revision) AS entry
  FROM scopes s FULL JOIN staff_active_scopes a
    ON s.collection = a.collection AND s.field ->> 'to' = a.directory
      AND s.field ->> 'kind' = 'reference' AND NOT coalesce(s.field ->> 'many', 0)
  LEFT JOIN pakshi_scope_membership r ON r.collection = a.collection AND r.key = a.key
  LEFT JOIN pakshi_scope_membership d ON d.collection = a.directory AND d.key = 'id'
  ORDER BY entry`;
}

/** Replacing an invitation gives it a new ID. Only assigned roles can restore a grant. */
export const readStaffGrantsSql = `WITH live AS (${live}), settings AS (
  SELECT json_array('setup', ownership, initialized_at) AS entry FROM staff_setup
  UNION ALL SELECT json_array('require_app', since) FROM staff_app_required
), roster AS (
  SELECT 'member' AS kind, id, role FROM staff_users
  UNION ALL SELECT 'invitation', id, role FROM staff_invitations
), roles AS (
  SELECT id, can FROM staff_roles WHERE id IN (SELECT role FROM roster UNION SELECT role FROM staff_assignments)
  UNION ALL SELECT key, value -> 'can' FROM live, json_each(definition, '$.roles')
    WHERE key IN (SELECT role FROM staff_assignments) AND key NOT IN (SELECT id FROM staff_roles)
)
SELECT entry FROM settings
UNION ALL SELECT json_array(kind, id, role) FROM roster
UNION ALL SELECT json_array('assignment', staff_id, directory, target, role) FROM staff_assignments
UNION ALL SELECT json_array('role', id, can) FROM roles
ORDER BY entry`;

export const staffRevision = async (grants: readonly string[]) =>
  grants.length ? sha256(grants.join("\n")) : null;

const direct = `SELECT json_array('grant', account_id, collection, entry, kind, source,
    since, until, closes_at, closes_because, ended) AS entry
  FROM access_grants ORDER BY account_id, collection, access_grants.entry, kind, source`;

const shared = `SELECT json_array('shared', through, holder, collection, entry, since, until,
    closes_because) AS entry
  FROM access_shared ORDER BY through, holder, collection, access_shared.entry`;

// access_members is updated by jobs. A move must see a removal even before those jobs run.
// Include stored references from earlier releases, which site code can use again.
const memberships = `WITH fields AS (
    SELECT accounts.id, field.key, field.value, field.type,
      substr(field.key, instr(field.key, ':') + 1) AS kind
    FROM accounts CROSS JOIN json_each(accounts.fields) field
  )
  SELECT json_array('member', fields.id, fields.key, member.value) AS entry
  FROM fields CROSS JOIN json_each(CASE WHEN fields.type = 'array'
    THEN fields.value ELSE json_array(fields.value) END) member
  WHERE (kind GLOB 'reference:*' OR kind GLOB 'references:*')
    AND EXISTS (SELECT 1 FROM access_shared
      WHERE through = substr(kind, instr(kind, ':') + 1) AND holder = member.value)
  ORDER BY fields.id, fields.key, member.value`;

type Entries = Iterable<{ entry: string }>;
type ReadEntries = (sql: string) => Entries;
type RevisionHash = { update(text: string): void; digest(encoding: "hex"): string };

function hashEntries(hash: RevisionHash, entries: Entries) {
  let found = false;
  for (const { entry } of entries) {
    found = true;
    hash.update(entry);
  }
  return found;
}

export function accessRevision(read: ReadEntries, hash: RevisionHash) {
  const hasDirect = hashEntries(hash, read(direct));
  const hasShared = hashEntries(hash, read(shared));
  if (hasShared) hashEntries(hash, read(memberships));
  return hasDirect || hasShared ? hash.digest("hex") : null;
}

const blockedPeople = `SELECT json_array('block', id, blocked_at) AS entry
  FROM accounts WHERE blocked_at IS NOT NULL ORDER BY id`;
// Repeating a block can add an inbox without changing blocked_at.
const blockedInboxes = `SELECT json_array('inbox', inbox, account_id) AS entry
  FROM accounts_blocked_inboxes ORDER BY inbox, account_id`;

export function blockRevision(read: ReadEntries, hash: RevisionHash) {
  if (!hashEntries(hash, read(blockedPeople))) return null;
  hashEntries(hash, read(blockedInboxes));
  return hash.digest("hex");
}

/** Everything that doesn't belong to Cloudflare or SQLite. */
export const readSchemaSql = `SELECT type, name, sql FROM sqlite_schema WHERE sql IS NOT NULL
  AND name NOT LIKE '\\_cf\\_%' ESCAPE '\\' AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\'
  ORDER BY type, name`;

export const keptNights = 7;
export const keepObjects = (keptNights + 1) * day;

export interface Night {
  readonly day: string;
  readonly id: string;
}

export type BackupAction =
  | { kind: "expire" | "begin" | "close" }
  | { kind: "records"; page: number }
  | { kind: "publish"; pages: number; missing: number };

/** Only page counts cross the Workflow boundary. The site's data stays in its bucket. */
export async function copyNight(run: (name: string, action: BackupAction) => Promise<number>) {
  let expired = 0;
  while (await run(`Expire ${expired}`, { kind: "expire" })) expired++;
  let missing = 0;
  let page = 0;
  try {
    missing = await run("Take snapshot", { kind: "begin" });
    let more;
    do {
      more = await run(`Records ${page}`, { kind: "records", page });
      page++;
    } while (more);
  } finally {
    await run("Close snapshot", { kind: "close" });
  }
  await run("Publish", { kind: "publish", pages: page, missing });
}
