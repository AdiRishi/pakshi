import { createHash } from "node:crypto";

import { referenceKey, type SiteDefinition, storedName } from "@repo/definition";
import type { Migrations } from "@repo/definition/deployment-api";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { DatabaseStatement } from "../site/asking/runtime-client.ts";
import { RestoreRefused } from "./errors.ts";
import { type AskDatabase, readAs } from "./progress.ts";

const pageSize = 500;
const AccessRow = Schema.Union([
  Schema.Tuple([Schema.String]),
  Schema.Tuple([Schema.String, Schema.String, Schema.NullOr(Schema.Int)]),
]);
const readRows = readAs(AccessRow);

const blocked = `SELECT json_array('account', id) FROM accounts
  WHERE blocked_at IS NOT NULL ORDER BY id`;
const inboxes = `SELECT json_array('inbox', inbox, account_id) FROM accounts_blocked_inboxes
  ORDER BY inbox, account_id`;

// Direct access can last beyond the paid period while the provider retries a charge.
const direct = `SELECT json_array(account_id, collection), entry, closes_at FROM access_grants
  WHERE closes_at IS NULL OR closes_at > ? ORDER BY account_id, collection, entry, kind, source`;
const shared = `SELECT json_array(through, holder, collection), entry, until FROM access_shared
  WHERE until IS NULL OR until > ? ORDER BY through, holder, collection, entry`;

// Membership is live as soon as a reference changes, before access_members catches up.
const members = `SELECT json_array(a.id, s.collection), s.entry, s.until
  FROM accounts a CROSS JOIN json_each(?) field
  CROSS JOIN json_each(a.fields, field.value ->> 0) member
  CROSS JOIN access_shared s ON s.through = field.value ->> 1 AND s.holder = member.value
  WHERE s.until IS NULL OR s.until > ?
  ORDER BY a.id, field.key, member.key, s.collection, s.entry`;

const digest = (key: string) => createHash("sha256").update(key).digest("base64");

const refused = () =>
  new RestoreRefused({
    reason:
      "That rewind would reopen or extend private access or remove an account block. Choose a later time.",
  });

const scan = Effect.fnUntraced(function* <E, R>(
  ask: AskDatabase<E, R>,
  queries: readonly DatabaseStatement[],
  accept: (row: typeof AccessRow.Type) => boolean,
) {
  for (const { sql, params = [] } of queries) {
    for (let offset = 0; ; offset += pageSize) {
      const [rows] = yield* ask([
        { sql: sql + " LIMIT ? OFFSET ?", params: [...params, pageSize, offset] },
      ]);
      const page = yield* readRows(rows);
      if (!page.every(accept)) return yield* refused();
      if (page.length < pageSize) break;
    }
  }
});

/** The site keeps today's code. Use its account fields at both moments. */
export const checkRewindAccess = Effect.fnUntraced(function* <E, R>(
  ask: AskDatabase<E, R>,
  migrations: typeof Migrations.Type,
  definition: SiteDefinition | undefined,
  now: number,
) {
  const fields = Object.entries(definition?.accounts?.fields ?? {}).flatMap(([name, field]) =>
    field.kind === "reference"
      ? [[`$."${referenceKey(storedName(name, field), field.to, field.many)}"`, field.to]]
      : [],
  );
  const queriesFor = (installed: typeof Migrations.Type) => {
    const queries: DatabaseStatement[] = [];
    if ("accounts" in installed) queries.push({ sql: blocked }, { sql: inboxes });
    if ("access" in installed) {
      queries.push({ sql: direct, params: [now] }, { sql: shared, params: [now] });
      if (fields.length) queries.push({ sql: members, params: [JSON.stringify(fields), now] });
    }
    return queries;
  };

  // Keep only digests across the database switch. Any one open grant suffices.
  const blocks = new Set<string>();
  const grants = new Map<string, number>();
  yield* scan(ask, queriesFor(migrations), ([key, entry, closes]) => {
    if (entry === undefined) blocks.add(digest(key));
    else {
      const item = digest(key + entry);
      grants.set(item, Math.max(grants.get(item) ?? 0, closes ?? Infinity));
    }
    return true;
  });

  return Effect.fnUntraced(function* (earlier: typeof Migrations.Type) {
    yield* scan(ask, queriesFor(earlier), ([key, entry, closes]) => {
      if (entry === undefined) {
        blocks.delete(digest(key));
        return true;
      }
      const end = closes ?? Infinity;
      return (
        (grants.get(digest(key + entry)) ?? 0) >= end ||
        (grants.get(digest(key + "all")) ?? 0) >= end
      );
    });
    if (blocks.size) return yield* refused();
  });
});
