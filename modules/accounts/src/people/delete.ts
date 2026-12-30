import { erasedAccounts } from "@repo/definition/hosting";
import { Email } from "@repo/email";
import { Files } from "@repo/files";
import { job } from "@repo/module/contract";
import { Bucket, Jobs, rowsOf, Database, Events, forgetAccount, tell } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { accounts } from "../contract/index.ts";
import { codePrefix } from "../sign-in/stored-code.ts";
import { findAddresses } from "./block.ts";
import { checkVersion, findPerson, noAccount } from "./rows.ts";

export const rememberJob = job("accounts.remember_erasure", { id: Schema.String });
export const rememberErasure = ({ id }: typeof rememberJob.payloadSchema.Type) =>
  Bucket.use((bucket) => Effect.asVoid(Effect.promise(() => bucket.put(erasedAccounts + id, ""))));

const readIds = rowsOf(rememberJob.payloadSchema);

/** A backup can predate the merge and still identify the person by a guest ID. */
const recordErasure = Effect.fnUntraced(function* (accountId: string) {
  const { sql } = yield* Database;
  const erased = yield* readIds(sql`INSERT OR IGNORE INTO accounts_erased (id)
    SELECT ${accountId} UNION ALL
    SELECT guest_id FROM accounts_merged_guests WHERE account_id = ${accountId}
    RETURNING id`);
  const jobs = yield* Jobs;
  return [
    ...(yield* Effect.forEach(erased, (person) => jobs.save(rememberJob, person))),
    ...(yield* (yield* Events).save("account.deleted", { accountId })),
  ];
});

/** Deletes a person and everything that belongs to them, and tells the site. */
const erase = Effect.fn("erase")(function* (
  id: string,
  version: string | undefined,
  restoring: boolean,
) {
  const { sql, batch, transaction } = yield* Database;
  yield* transaction(
    Effect.gen(function* () {
      const person = yield* findPerson(id);
      if (!person) return yield* noAccount(id);
      yield* checkVersion(person, version);
      const known = yield* findAddresses(person);
      yield* tell(accounts, "erased", { account: id, addresses: known, restoring });
      const addresses = sql<object>`SELECT value FROM json_each(${JSON.stringify(known)})`;
      yield* batch([
        ...(yield* (yield* Files).erase("accounts", sql`SELECT ${id} AS id`)),
        ...(yield* Email).forgetRecipients(addresses, id),
        ...(yield* forgetAccount({ accountId: id, addresses })),
        sql`DELETE FROM accounts_codes WHERE identifier IN
          (SELECT ${codePrefix("sign-in")} || value FROM (${addresses}))
          OR instr(identifier, ${`${codePrefix("change-email")}${id.toLowerCase()} `}) = 1`,
        ...(restoring ? [] : yield* recordErasure(id)),
        sql`DELETE FROM accounts WHERE id = ${id}`,
      ]);
    }),
  );
});

export const deleteAccount = (id: string, version?: string) => erase(id, version, false);

/** The deletion job can still be waiting for R2 when a command asks. */
export const erasedIds = Effect.gen(function* () {
  const { sql } = yield* Database;
  const bucket = yield* Bucket;
  // A lost database can leave only the bucket.
  const [table] = yield* sql`SELECT 1 FROM sqlite_schema WHERE name='accounts_erased'`;
  const local = table ? yield* readIds(sql`SELECT id FROM accounts_erased`) : [];
  const ids = new Set(local.map((row) => row.id));
  let cursor: string | undefined;
  do {
    const page = yield* Effect.promise(() =>
      bucket.list({ prefix: erasedAccounts, ...(cursor && { cursor }) }),
    );
    for (const file of page.objects) ids.add(file.key.slice(erasedAccounts.length));
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return [...ids];
});

/** Runs the same hooks as an erasure, without telling the site's code a second time. */
export const eraseAgain = Effect.gen(function* () {
  const { sql } = yield* Database;
  // Before verification, an app profile can share the guest's address but cannot erase purchases by email.
  const people = yield* readIds(sql`SELECT id FROM accounts_erased INNER JOIN accounts USING (id)
    ORDER BY accounts.user_id IS NULL`);
  for (const person of people) yield* erase(person.id, undefined, true);
});
