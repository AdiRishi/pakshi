import type { SiteDefinition } from "@repo/definition";
import type { InputOf } from "@repo/module/contract";
import { saveOutgoing, sendJob } from "@repo/module/host";
import {
  Call,
  Database,
  type FindAttention,
  Jobs,
  mayDo,
  type Noticed,
  type ReadThing,
  rowsOf,
  staffRefusal,
} from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { forStaff } from "../texts/staff/index.ts";
import { readAddress } from "./address.ts";
import { Message, type receivers } from "./contract.ts";

const readReceivers = rowsOf(
  Schema.Struct({
    name: Schema.String,
    address: Schema.NullOr(Schema.String),
    is_off: Schema.BooleanFromBit,
    waiting: Schema.Int,
    failed: Schema.Int,
    revision: Schema.Int,
    last_taken: Schema.NullOr(Schema.Int),
    last_failed: Schema.NullOr(Schema.Int),
    status: Schema.NullOr(Schema.Int),
  }),
);

/** Those in the definition, whether or not staff have said where they are. */
const findReceivers = Effect.gen(function* () {
  const { sql } = yield* Database;
  const { webhooks = {} } = (yield* Call).release.definition;
  const names = JSON.stringify(Object.keys(webhooks));
  const rows =
    yield* readReceivers(sql`SELECT n.value AS name, r.address, coalesce(r.is_off, 0) AS is_off,
      (SELECT count(*) FROM pakshi_outgoing WHERE webhook = n.value AND state = 'waiting') AS waiting,
      (SELECT count(*) FROM pakshi_outgoing WHERE webhook = n.value AND state = 'failed') AS failed,
      coalesce(r.revision, 0) AS revision,
      (SELECT max(tried_at) FROM pakshi_outgoing WHERE webhook = n.value AND state = 'taken')
        AS last_taken,
      (SELECT max(tried_at) FROM pakshi_outgoing WHERE webhook = n.value AND state = 'failed')
        AS last_failed,
      (SELECT status FROM pakshi_outgoing WHERE webhook = n.value AND state = 'failed'
        ORDER BY tried_at DESC LIMIT 1) AS status
    FROM json_each(${names}) n LEFT JOIN pakshi_receivers r ON r.name = n.value ORDER BY n.key`);
  return rows.map((row) => ({ ...row, events: webhooks[row.name]?.events ?? [] }));
});

const isOwner = Effect.map(Call, ({ staff }) => mayDo(staff, "staff.edit"));

export const list = Effect.fnUntraced(function* () {
  const seesAll = yield* isOwner;
  return (yield* findReceivers).map((one) => ({
    name: one.name,
    address: seesAll ? one.address : null,
    hasAddress: one.address !== null,
    isOff: one.is_off,
    events: one.events,
    waiting: one.waiting,
    failed: one.failed,
    revision: one.revision,
    lastFailedAt: one.last_failed,
    lastTakenAt: one.last_taken,
  }));
});

const refuseUnknown = Effect.fnUntraced(function* (name: string) {
  if ((yield* Call).release.definition.webhooks?.[name]) return;
  return yield* staffRefusal("not_found", forStaff.said("receivers.gone"));
});

export const setAddress = Effect.fnUntraced(function* ({
  name,
  address,
}: InputOf<typeof receivers, "set_address">) {
  yield* refuseUnknown(name);
  const { sql } = yield* Database;
  const at = address === null || !address.trim() ? null : yield* readAddress(address);
  yield* sql`INSERT INTO pakshi_receivers (name, address) VALUES (${name}, ${at})
    ON CONFLICT (name) DO UPDATE SET address = excluded.address, is_off = 0,
      revision = revision + 1 WHERE address IS NOT excluded.address OR is_off = 1`;
  // An owner doesn't want them to arrive, and they may be about people.
  if (at === null)
    yield* sql`UPDATE pakshi_outgoing SET state = 'dropped', data = NULL, answer = NULL
      WHERE webhook = ${name} AND state = 'waiting'`;
});

export const resume = Effect.fnUntraced(function* ({
  name,
  revision,
}: InputOf<typeof receivers, "resume">) {
  yield* refuseUnknown(name);
  const { sql } = yield* Database;
  const changed = yield* sql`UPDATE pakshi_receivers SET is_off = 0, revision = revision + 1
    WHERE name = ${name} AND revision = ${revision} AND address IS NOT NULL AND is_off = 1
    RETURNING name`;
  if (!changed.length) return yield* staffRefusal("condition", forStaff.said("receivers.changed"));
});

/** What a receiver sees of it has the name of an event that no site can have. */
export const tryOne = Effect.fnUntraced(function* ({ name }: InputOf<typeof receivers, "try">) {
  yield* refuseUnknown(name);
  const id = crypto.randomUUID();
  const data = {
    type: "test",
    timestamp: new Date(yield* Clock.currentTimeMillis).toISOString(),
    data: {},
  };
  const saving = yield* saveOutgoing({ id, webhook: name, event: null, data });
  yield* Effect.all(saving, { discard: true });
});

const atOnce = 50;
const readMessages = rowsOf(Schema.Struct({ ...Message.fields, retained: Schema.BooleanFromBit }));
export const listMessages = Effect.fnUntraced(function* ({
  name,
  cursor,
  failedOnly,
}: InputOf<typeof receivers, "messages">) {
  yield* refuseUnknown(name);
  const { sql } = yield* Database;
  const [madeAt = "", id = ""] = cursor?.split(" ") ?? [];
  const isLater = cursor === null ? sql`1` : sql`(made_at, id) < (${Number(madeAt)}, ${id})`;
  const filter = failedOnly ? sql`state = 'failed'` : sql`1`;
  const items = yield* readMessages(sql`SELECT id, event, state, tries, made_at AS "madeAt",
      attempt_id AS attempt, data IS NOT NULL AS retained, tried_at AS "triedAt", status,
      ${(yield* isOwner) ? sql`answer` : sql`NULL AS answer`}, problem
    FROM pakshi_outgoing WHERE webhook = ${name} AND ${filter} AND ${isLater}
    ORDER BY made_at DESC, id DESC LIMIT ${atOnce}`);
  const last = items.length === atOnce ? items.at(-1) : undefined;
  return { items, next: last ? `${last.madeAt} ${last.id}` : null };
});

export const resolveFailure = Effect.fnUntraced(function* (
  { name, id, attempt, revision }: InputOf<typeof receivers, "send_again">,
  action: "retry" | "dismiss",
) {
  yield* refuseUnknown(name);
  const { sql } = yield* Database;
  const retry = action === "retry";
  const change = retry
    ? sql`state = 'waiting', tries = 0, attempt_id = NULL`
    : sql`state = 'dropped', data = NULL`;
  const changed = yield* sql`UPDATE pakshi_outgoing SET ${change}
    WHERE id = ${id} AND webhook = ${name} AND state = 'failed' AND attempt_id IS ${attempt}
      ${retry ? sql`AND data IS NOT NULL` : sql``}
      AND EXISTS (SELECT 1 FROM pakshi_receivers WHERE name = ${name} AND revision = ${revision}
        ${retry ? sql`AND address IS NOT NULL AND is_off = 0` : sql``})
    RETURNING id`;
  if (!changed.length) return yield* staffRefusal("condition", forStaff.said("receivers.changed"));
  if (retry) yield* yield* (yield* Jobs).save(sendJob, { id, webhook: name }, { key: id });
});

const readName = Schema.decodeUnknownEffect(Schema.Struct({ name: Schema.String }));
/** For the activity log. An address often has a key in it, so the log only says that it changed. */
export const receiverThing: ReadThing<Database> = Effect.fnUntraced(function* (input) {
  const { name } = yield* Effect.orDie(readName(input));
  return { kind: "receiver", id: name, name, needs: "settings.edit", fields: {} };
});

/** Where a service is only an owner can say. Whatever else went wrong is one line for each service. */
export const attention: FindAttention<never> = Effect.gen(function* () {
  return (yield* findReceivers).flatMap((one): Noticed[] => {
    const { name, failed, status } = one;
    const about = { count: null, by: null, opens: { place: "receiver", id: name } } as const;
    const missing: Noticed = {
      ...about,
      needs: "staff.edit",
      section: "waiting",
      title: forStaff.said("receivers.missing", { name }),
      detail: forStaff.said("receivers.missingWhy"),
      at: null,
    };
    const problem: Noticed = {
      ...about,
      needs: "settings.edit",
      section: "problem",
      kind: `webhooks.${name}`,
      title: forStaff.said("receivers.failed", { name }),
      detail: [
        ...(failed
          ? [
              forStaff.said("receivers.failedMany", { count: failed }),
              status === null
                ? forStaff.said("receivers.noAnswer")
                : forStaff.said("receivers.lastAnswer", { status }),
            ]
          : []),
        forStaff.said(one.is_off ? "receivers.off" : "receivers.next"),
      ],
      at: one.last_failed,
    };
    return [...(one.address === null ? [missing] : []), ...(failed || one.is_off ? [problem] : [])];
  });
});

const aMonth = 30 * 24 * 3_600_000;
/**
 * Once a night. One that failed stays until staff say that it's fine, unless the site has given up the
 * service, because then nobody sees it.
 */
export const tidy = Effect.gen(function* () {
  const { sql } = yield* Database;
  const { webhooks = {} } = (yield* Call).release.definition;
  const names = JSON.stringify(Object.keys(webhooks));
  const now = yield* Clock.currentTimeMillis;
  yield* sql`UPDATE pakshi_outgoing SET data = NULL
    WHERE state = 'failed' AND data IS NOT NULL AND tried_at < ${now - aMonth}`;
  yield* sql`DELETE FROM pakshi_outgoing WHERE made_at < ${now - 3 * aMonth} AND (state IN ('taken', 'dropped')
    OR state = 'failed' AND webhook NOT IN (SELECT value FROM json_each(${names})))`;
});

/** On a developer's computer nobody asks for an address, and nothing is sent there. */
export const pretendReceivers = Effect.fnUntraced(function* ({ webhooks = {} }: SiteDefinition) {
  const { sql } = yield* Database;
  for (const name of Object.keys(webhooks))
    yield* sql`INSERT INTO pakshi_receivers (name, address)
      VALUES (${name}, ${`https://${name}.example/`}) ON CONFLICT DO NOTHING`;
});
