import { PermissionSchema, SaidSchema } from "@repo/definition/schema";
import type { Json } from "@repo/definition/wire";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import * as SqlSchema from "effect/sql/SqlSchema";
import type { Statement } from "effect/sql/Statement";

import { Call } from "../calls/call.ts";
import { permissionsOf } from "../calls/contract.ts";
import { type Answer, answerFailure } from "../calls/dispatch.ts";
import type { Failure } from "../calls/failure.ts";
import { Database } from "../database/database.ts";
import { forgetFailures } from "../jobs/forget.ts";
import { log as failures } from "../log/work.ts";
import { Recording } from "../operations/recorded.ts";
import { alongside, Pending } from "./alongside.ts";
import { forHistory } from "./records.ts";
import { KeptValue, type Logging, Named, type ReadThing, type Thing } from "./thing.ts";

/** One field that somebody changed. A `null` was empty. */
export const LoggedChange = Schema.Struct({
  name: Schema.String,
  label: SaidSchema,
  of: Schema.optionalKey(Schema.String),
  before: KeptValue,
  after: KeptValue,
  entry: Schema.optionalKey(Schema.Struct({ collection: Schema.String, id: Schema.String })),
  needs: Schema.optionalKey(PermissionSchema),
  /** Somebody erased the values since. */
  isForgotten: Schema.optionalKey(Schema.Literal(true)),
});
type LoggedChange = typeof LoggedChange.Type;
const Changes = Schema.fromJsonString(Schema.Array(LoggedChange));
const writeChanges = Schema.encodeSync(Changes);
const writeNames = Schema.encodeSync(Schema.fromJsonString(Schema.Array(Named)));
const writeLabel = Schema.encodeSync(Schema.fromJsonString(SaidSchema));

const isSame = (one: KeptValue, other: KeptValue) => JSON.stringify(one) === JSON.stringify(other);
/** Nobody reads a whole article in the log, and it has its own versions. */
const longest = 300;
const cut = (value: KeptValue) =>
  Predicate.isString(value) && value.length > longest ? `${value.slice(0, longest)}…` : value;

/** What is different. A thing that was just made has no list, because it can be opened. */
function compare(before: Thing | null, after: Thing | null): readonly LoggedChange[] {
  if (!before || !after) return [];
  const names = new Set([...Object.keys(before.fields), ...Object.keys(after.fields)]);
  return [...names].flatMap((name) => {
    const [was, is] = [before.fields[name], after.fields[name]];
    const field = is ?? was;
    const [old, next] = [was?.value ?? null, is?.value ?? null];
    if (!field || isSame(old, next)) return [];
    const { label, of, entry, needs } = field;
    return [
      {
        name,
        label,
        before: cut(old),
        after: cut(next),
        ...(of && { of }),
        ...(entry && { entry }),
        ...(needs && { needs }),
      },
    ];
  });
}

const together = 15 * 60_000;

/** The line that they began a moment ago for the same thing, if nobody came between. */
const findRunning = Effect.fnUntraced(function* (id: string, thing: Thing) {
  const { sql } = yield* Database;
  const read = SqlSchema.findAll({
    Request: Schema.Void,
    Result: Schema.Struct({ id: Schema.String, changes: Changes }),
    execute: () => sql`SELECT last.id, last.changes FROM pakshi_activity AS mine
      JOIN pakshi_activity AS last ON last.id = (SELECT id FROM pakshi_activity
        WHERE kind = ${thing.kind} AND collection IS ${thing.collection ?? null}
          AND thing_id = ${thing.id} AND id <> mine.id ORDER BY number DESC LIMIT 1)
      WHERE mine.id = ${id} AND last.staff_id = mine.staff_id AND last.operation = mine.operation
        AND last.at > mine.at - ${together}`,
  });
  return (yield* read())[0];
});

/** Keeps what was there first, and drops what is as it was. */
const joined = (first: readonly LoggedChange[], then: readonly LoggedChange[]) => {
  const all = new Map(first.map((change) => [change.name, change]));
  for (const change of then) {
    const original = all.get(change.name);
    all.set(change.name, original ? { ...change, before: original.before } : change);
  }
  return [...all.values()].filter(({ before, after }) => !isSame(before, after));
};

interface Deed {
  readonly operation: string;
  /** The whole name of the sentence about it. Its places are {thing} and {note}. */
  readonly did: string;
  readonly thing: Thing | null;
  /** How it was before, if the line is written once it is done. */
  readonly before?: Thing | null;
  /** For a line that several requests write together. */
  readonly id?: string;
  /** What somebody does to many at once has a line for each, and this is the same for all. */
  readonly together?: string | undefined;
}

/** Whoever reads what was there before and after needs what both of them need. */
const writeNeeds = (...things: readonly (Thing | null)[]) => {
  const all = things.flatMap((thing) =>
    thing ? [...permissionsOf(thing.needs), ...(thing.names ?? [])] : [],
  );
  return all.length
    ? writeNames([...new Map(all.map((one) => [JSON.stringify(one), one])).values()])
    : null;
};

/** The statement that writes one line, if it isn't there yet, and the ID of that line. */
export const lineFor = Effect.fnUntraced(function* ({
  operation,
  did,
  thing,
  before = null,
  id = crypto.randomUUID(),
  together,
}: Deed) {
  const { sql } = yield* Database;
  const { staff, pressedBy } = yield* Call;
  const by = staff ?? pressedBy;
  const statement = sql<object>`INSERT INTO pakshi_activity ${sql.insert({
    id,
    at: yield* Clock.currentTimeMillis,
    staff_id: by?.id ?? null,
    staff_name: by?.name ?? null,
    by_button: staff ? null : (pressedBy?.button ?? null),
    operation,
    did,
    kind: thing?.kind ?? null,
    collection: thing?.collection ?? null,
    thing_id: thing?.id ?? null,
    thing_name: thing && writeLabel(thing.name),
    needs: writeNeeds(thing),
    account_id: thing?.accountId ?? null,
    address: thing?.address?.toLowerCase() ?? null,
    from_collection: thing?.from?.collection ?? null,
    from_id: thing?.from?.id ?? null,
    note: thing?.note ?? null,
    changes: writeChanges(compare(before, thing)),
    has_failed: 0,
    together: together ?? null,
  })} ON CONFLICT (id) DO NOTHING`;
  return { id, statement };
});

/** What one of many at once needs around it. */
export interface Besides extends Pick<Deed, "together"> {
  /** Saved together with the change, like the line itself. */
  readonly marks?: readonly Statement<object>[];
}

interface Asked<Services> extends Logging, Besides, Pick<Deed, "operation" | "did"> {
  readonly input: Json;
  /** The readers of all modules. */
  readonly things: { readonly [name: string]: ReadThing<Services> };
}

type Found = Effect.Success<ReturnType<ReadThing<never>>>;
export const isSeveral = (found: Found): found is readonly (Thing | null)[] => Array.isArray(found);

/**
 * Does what a member of staff asks, and writes a line about each thing that it is about. The lines are
 * saved in the transaction or the batch of the first change. What was there before and after is added
 * around it. If it stops halfway, they say so, because what it saved by then is still there. Only an
 * operation that waits, and writes outside of both, can leave a change without a line, if something
 * fails right after it.
 */
export const withLine = <Services, R>(
  { operation, did, input, log, thing: name, things, together, marks = [] }: Asked<Services>,
  work: Effect.Effect<Answer, never, R>,
): Effect.Effect<Answer, never, R | Services | Call | Database> => {
  if (log === "never") return work;
  const read = name === undefined ? undefined : things[name];
  const look = (done?: Json): Effect.Effect<readonly (Thing | null)[], Failure, Services | Call> =>
    read && Predicate.isObject(input) && !Array.isArray(input)
      ? // SAFETY: An object in JSON has a value of JSON under each key.
        Effect.flatMap(read(input as { readonly [key: string]: Json }, done), (found) =>
          forHistory(isSeveral(found) ? found : [found]),
        )
      : Effect.succeed([null]);

  return Effect.gen(function* () {
    const before = yield* look();
    const lines = yield* Effect.forEach(before, (thing) =>
      lineFor({ operation, did: thing?.did ?? did, thing, together }),
    );
    const pending = alongside([...lines.map(({ statement }) => statement), ...marks]);
    const recording: Recording = {};
    const answer = yield* work.pipe(
      Effect.provideService(Pending, pending),
      Effect.provideService(Recording, recording),
    );
    const hasFailed = !("ok" in answer);
    if (hasFailed && !pending.isSaved()) return answer;
    if (recording.outcome === "repeated" && !pending.isSaved()) {
      // The line stands where it was done. Only the work on many still waits for its marks.
      if (marks.length) yield* (yield* Database).batch(marks);
      return answer;
    }
    if (!pending.isSaved()) yield* pending.saveNow;
    const after = log === "download" ? before : yield* look("ok" in answer ? answer.ok : undefined);
    const finished = lines.map(({ id }, index) => ({
      id,
      did,
      before: before[index] ?? null,
      after: after[index] ?? null,
    }));
    // It is done by now, so a line that stays short must not look like a failure to them.
    yield* finish(finished, { log, hasFailed }).pipe(
      Effect.catchCause((cause) => failures.error("A line of the activity stays short", cause)),
    );
    return answer;
  }).pipe(Effect.catchCause(answerFailure));
};

interface Finished {
  readonly id: string;
  readonly did: string;
  readonly before: Thing | null;
  readonly after: Thing | null;
}
interface How extends Pick<Logging, "log"> {
  readonly hasFailed: boolean;
}

/** Adds to the lines what is known only now. */
const finish = Effect.fnUntraced(function* (lines: readonly Finished[], how: How) {
  const { batch } = yield* Database;
  const statements = yield* Effect.forEach(lines, (line) => finishing(line, how));
  yield* batch(statements.flat());
});

const finishing = Effect.fnUntraced(function* (
  { id, did, before, after }: Finished,
  { log, hasFailed }: How,
) {
  const { sql } = yield* Database;
  const failed = hasFailed
    ? [sql<object>`UPDATE pakshi_activity SET has_failed = 1 WHERE id = ${id}`]
    : [];
  const thing = after ?? before;
  if (!thing) return failed;
  const isGone = before !== null && after === null;
  const changes = compare(before, after);
  // Studio saves a draft again that is as it was.
  if (log === "draft" && before && !changes.length)
    return [sql<object>`DELETE FROM pakshi_activity WHERE id = ${id}`];
  const running = log === "draft" ? yield* findRunning(id, thing) : undefined;
  return [
    ...failed,
    ...(running ? [sql<object>`DELETE FROM pakshi_activity WHERE id = ${running.id}`] : []),
    sql<object>`UPDATE pakshi_activity SET kind = ${thing.kind},
      collection = ${thing.collection ?? null}, thing_id = ${thing.id}, needs = ${writeNeeds(before, after)},
      thing_name = ${isGone && thing.isPersonal ? null : writeLabel(thing.name)},
      account_id = ${thing.accountId ?? null}, address = ${thing.address?.toLowerCase() ?? null}, note = ${thing.note ?? null}, did = ${thing.did ?? did},
      is_gone = ${isGone ? 1 : 0},
      changes = ${writeChanges(running ? joined(running.changes, changes) : changes)}
      WHERE id = ${id}`,
  ];
});

/**
 * Gives the lines that only know an address to the account that had it, because it gets another one.
 * Otherwise nobody would find them any more when the person is erased.
 */
export const keepLinesOf = Effect.fnUntraced(function* (accountId: string, address: string) {
  const { sql } = yield* Database;
  return sql<object>`UPDATE pakshi_activity SET account_id = ${accountId}
    WHERE account_id IS NULL AND address = ${address.toLowerCase()}`;
});

/** Things of one kind, as the log and the notes name them. `ids` is a query. */
export interface Things {
  readonly kind: "order" | "payment" | "subscription" | "entry";
  /** Of entries. */
  readonly collection?: string;
  readonly ids: Statement<object>;
}

/**
 * Says whose something is from now on, such as an order of a guest who has made an account. What is
 * known of it then goes with that account.
 */
export const keepThingsOf = Effect.fnUntraced(function* (accountId: string, things: Things) {
  const { sql } = yield* Database;
  const { kind, collection = null, ids } = things;
  return ["pakshi_activity", "pakshi_notes"].map(
    (table) => sql<object>`UPDATE ${sql(table)} SET account_id = ${accountId}
      WHERE account_id IS NULL AND kind = ${kind} AND collection IS ${collection}
        AND thing_id IN (${ids})`,
  );
});

/** A guest's notes and history must still be found when the account is erased. */
export const moveHistory = Effect.fnUntraced(function* (from: string, account: string) {
  const { sql } = yield* Database;
  return ["pakshi_activity", "pakshi_notes"].map(
    (table) => sql<object>`UPDATE ${sql(table)} SET account_id = ${account},
      thing_id = CASE WHEN kind = 'person' THEN ${account} ELSE thing_id END
      WHERE account_id = ${from}`,
  );
});

interface Forgetting {
  readonly notes: Statement<object>;
  readonly lines: Statement<object>;
  /** What somebody did something to with many others. */
  readonly items: Statement<object>;
  readonly failures: Parameters<typeof forgetFailures>[0];
}
/**
 * Who did what and when stays, with the names of the fields that they changed, so nobody can empty
 * their own lines.
 */
const forget = Effect.fnUntraced(function* ({ notes, lines, items, failures }: Forgetting) {
  const { sql } = yield* Database;
  return [
    sql<object>`DELETE FROM pakshi_notes WHERE ${notes}`,
    sql<object>`UPDATE pakshi_activity SET thing_name = NULL, address = NULL,
      from_collection = NULL, from_id = NULL, changes = (
      SELECT json_group_array(json_remove(json_set(value, '$.before', NULL, '$.after', NULL,
        '$.isForgotten', json('true')), '$.of'))
      FROM json_each(changes)) WHERE ${lines}`,
    // What stayed as it was when somebody did something to many.
    sql<object>`UPDATE pakshi_work_items SET name = NULL, message = NULL
      WHERE ${items} AND message IS NOT NULL`,
    ...(yield* forgetFailures(failures)),
  ];
});

interface Forgotten extends Things {
  /** Selects those that were in them, for lines about somebody who has no account. */
  readonly addresses?: Statement<object>;
  /**
   * Whether the log goes on saying what they were. It does for what was in the bin for 30 days, or
   * somebody could hide what they deleted by waiting.
   */
  readonly staysInLog?: boolean;
}

/**
 * Whatever deletes things for good runs this with it, before they are gone: an erase, the end of the
 * 30 days in the bin, `retain`, and what nobody paid for. It takes the notes about them, and the names in
 * the log and in work that failed.
 */
export const forgetThings = Effect.fnUntraced(function* (things: Forgotten) {
  const { sql } = yield* Database;
  const { kind, collection = null, ids, addresses = sql`SELECT NULL WHERE 0` } = things;
  const isIt = sql`kind = ${kind} AND collection IS ${collection} AND thing_id IN (${ids})`;
  if (things.staysInLog) return [sql<object>`DELETE FROM pakshi_notes WHERE ${isIt}`];
  return yield* forget({
    notes: isIt,
    lines: sql`(${isIt})
      OR (from_collection = ${collection} AND from_id IN (${ids}))
      OR (account_id IS NULL AND address IN (${addresses}))`,
    items: sql`thing_id IN (${ids})`,
    failures: { addresses, collection, ids },
  });
});

/**
 * The same for an account that somebody erases, with all that is theirs. `addresses` selects those
 * that it has had.
 */
export const forgetAccount = Effect.fnUntraced(function* ({
  accountId,
  addresses,
}: {
  readonly accountId: string;
  readonly addresses: Statement<object>;
}) {
  const { sql } = yield* Database;
  return yield* forget({
    notes: sql`account_id = ${accountId}`,
    lines: sql`account_id = ${accountId} OR (account_id IS NULL AND address IN (${addresses}))`,
    items: sql`thing_id = ${accountId}`,
    failures: { addresses, accountId },
  });
});
