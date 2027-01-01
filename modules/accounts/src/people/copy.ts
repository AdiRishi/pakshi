import { epochMillis } from "@repo/definition/time";
import { copyValues } from "@repo/fields";
import type { InputOf } from "@repo/module/contract";
import { Call, Database, tell, readCopyRows } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { accounts } from "../contract/index.ts";
import { accountFields } from "../fields/kinds.ts";
import { findAddresses } from "./block.ts";
import { groupsOfPeople } from "./groups.ts";
import { accountLinks } from "./references.ts";
import { checkVersion, findPerson, noAccount } from "./rows.ts";

/** One person's own data. The Studio page can also name other people who share a mailbox. */
export const copyPerson = Effect.fn("accounts.copy")(function* ({
  id,
  version,
}: InputOf<typeof accounts, "copy">) {
  const row = (yield* findPerson(id)) ?? (yield* noAccount(id));
  yield* checkVersion(row, version);
  const { sql } = yield* Database;
  const addresses = yield* findAddresses(row);
  const known = sql`SELECT value FROM json_each(${JSON.stringify(addresses)})`;
  const parts = yield* tell(accounts, "copied", { account: id, addresses });
  const fields = accountFields((yield* Call).release.definition);
  const { values, files } = yield* copyValues(
    fields,
    [row.fields],
    addresses,
    yield* accountLinks(fields, [row.fields]),
  );
  const all = [...files, ...parts.flatMap((part) => part.files ?? [])];
  return {
    data: {
      person: {
        id,
        ...(row.user_id !== null && { userId: row.user_id }),
        name: row.name,
        email: row.email,
        phone: row.phone,
        language: row.language,
        formerAddresses: addresses.filter((address) => address !== row.email),
        hasAccount: row.may_sign_in,
        emailVerified: row.email_proven,
        blockedAt: row.blocked_at,
        createdAt: epochMillis(row.created_at),
        updatedAt: epochMillis(row.updated_at),
        joinedAt: row.joined_at,
        invitedAt: row.invited_at,
        fields: values[0] ?? {},
        groups: (yield* groupsOfPeople([id]))(id),
        sessions: yield* readCopyRows(sql`SELECT created_at, updated_at, expires_at
          FROM accounts_sessions WHERE account_id = ${id}`),
        logins: yield* readCopyRows(sql`SELECT provider, provider_account_id, created_at
          FROM accounts_logins WHERE account_id = ${id}`),
        passkeys: yield* readCopyRows(sql`SELECT device_type, backed_up, created_at
          FROM accounts_passkeys WHERE account_id = ${id}`),
      },
      deliveries:
        yield* readCopyRows(sql`SELECT payload ->> 'to' AS recipient, saved_at, 'pending' AS status
        FROM pakshi_jobs WHERE name = 'email.deliver' AND lower(payload ->> 'to') IN
          (${known})
        UNION ALL SELECT payload ->> 'to', saved_at, status FROM pakshi_jobs_failed
        WHERE name = 'email.deliver' AND status = 'failed' AND lower(payload ->> 'to') IN
          (${known})`),
      activity: yield* readCopyRows(sql`SELECT at, operation, kind, collection, has_failed
        FROM pakshi_activity WHERE account_id = ${id} OR (account_id IS NULL AND address IN
          (${known})) ORDER BY number`),
      notes: [
        ...(yield* readCopyRows(sql`SELECT at, kind, collection, text FROM pakshi_notes
          WHERE account_id = ${id} ORDER BY number`)),
        ...parts.flatMap((part) => part.notes ?? []),
      ],
      ...Object.fromEntries(parts.flatMap(({ data }) => Object.entries(data))),
    },
    files: [...new Map(all.map((file) => [file.id, file])).values()],
  };
});
