import { everyPointing } from "@repo/accounts";
import type { SiteDefinition } from "@repo/definition";
import { job } from "@repo/module/contract";
import { Call, Database, Jobs, rowsOf, transaction } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

export const compareJob = job("access.compare", { accountId: Schema.String });
export const compareLater = (accountId: string) =>
  Jobs.use(({ save }) => save(compareJob, { accountId }, { key: accountId }));

// A cleared reference must still lead us to the account until we compare it again.
// Only the live references decide access.
export const indexMemberships = Effect.fnUntraced(function* (accountId: string) {
  const { sql } = yield* Database;
  const pointing = everyPointing((yield* Call).release.definition);
  yield* sql`DELETE FROM access_members WHERE account_id = ${accountId}`;
  if (pointing)
    yield* sql`INSERT INTO access_members (account_id, through, holder)
      SELECT DISTINCT account_id, through, holder FROM (${sql.literal(pointing)})
      WHERE account_id = ${accountId} AND holder IS NOT NULL`;
});

const Holder = Schema.Struct({ collection: Schema.String, id: Schema.String });
export const membersJob = job("access.compare_members", {
  holder: Schema.NullOr(Holder),
  after: Schema.String,
});

const pageOfMembers = (holder: typeof Holder.Type | null, after: string) =>
  Jobs.use(({ save }) => {
    const key = JSON.stringify([holder?.collection, holder?.id, after]);
    return save(membersJob, { holder, after }, { key });
  });

export const compareMembersLater = Effect.fnUntraced(function* (holder: typeof Holder.Type) {
  yield* yield* pageOfMembers(holder, "");
});

export const recheckReferences = Effect.fnUntraced(function* (
  site: SiteDefinition,
  before: SiteDefinition | undefined,
) {
  if (!before || everyPointing(site) === everyPointing(before)) return [];
  return [yield* pageOfMembers(null, "")];
});

const pageSize = 50;
const readMembers = rowsOf(Schema.Struct({ account_id: Schema.String }));

// A release can drop a reference field or restore one with values from an earlier release.
const pastAndPresentMembers = Effect.fnUntraced(function* (after: string) {
  const { sql } = yield* Database;
  const pointing = everyPointing((yield* Call).release.definition);
  const past = sql`SELECT DISTINCT account_id FROM access_members WHERE account_id > ${after}`;
  if (!pointing) return past;
  return sql`${past} UNION SELECT account_id FROM (${sql.literal(pointing)})
    WHERE account_id > ${after} AND holder IS NOT NULL`;
});

export const compareMembers = Effect.fnUntraced(function* ({
  holder,
  after,
}: typeof membersJob.payloadSchema.Type) {
  const { sql } = yield* Database;
  const members = holder
    ? sql`SELECT account_id FROM access_members
        WHERE through = ${holder.collection} AND holder = ${holder.id} AND account_id > ${after}`
    : yield* pastAndPresentMembers(after);
  const page = yield* readMembers(sql`${members} ORDER BY account_id LIMIT ${pageSize}`);
  for (const { account_id } of page) yield* yield* compareLater(account_id);
  const last = page.at(-1);
  if (last && page.length === pageSize) yield* yield* pageOfMembers(holder, last.account_id);
}, transaction);
