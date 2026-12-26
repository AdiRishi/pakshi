import type {
  R2Bucket,
  R2UploadedPart,
  SqlStorage,
  SqlStorageValue,
} from "@cloudflare/workers-types";
import { DeploymentApi } from "@repo/definition/deployment-api";
import { deployerKeyEnd } from "@repo/definition/hosting";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

import { Bindings, SiteObject } from "../bindings.ts";

/** Where copies of the database wait in the bucket until a command has fetched them. */
const copiesFolder = "pakshi/copies/";
const partBytes = 8 * 1024 * 1024;
const rowsAtOnce = 500;

type Value = string | number | null;

const ask = Effect.fnUntraced(function* (
  batch: readonly { readonly sql: string; readonly params?: readonly Value[] }[],
) {
  const { storage } = yield* SiteObject;
  return storage.transactionSync(() =>
    batch.map(({ sql, params = [] }) => [...storage.sql.exec(sql, ...params).raw<Value[]>()]),
  );
});

const quoted = (name: string) => `"${name.replaceAll('"', '""')}"`;

/** A value as SQLite reads it, on one line. */
function literal(value: SqlStorageValue) {
  if (value === null) return "NULL";
  if (value instanceof ArrayBuffer) return `X'${Buffer.from(value).toString("hex")}'`;
  if (Number.isFinite(value)) return String(value);
  return `'${String(value).replaceAll("'", "''")}'`
    .replaceAll("\n", "'||char(10)||'")
    .replaceAll("\r", "'||char(13)||'");
}

interface Item {
  readonly [column: string]: SqlStorageValue;
  readonly type: string;
  readonly name: string;
  readonly sql: string;
}

/**
 * The whole database as SQL: the tables, then a row on each line, then the indexes and triggers.
 * It reads some rows each time that it is asked for more.
 */
function* dump(sql: SqlStorage): Generator<string> {
  const items = sql
    .exec<Item>(
      `SELECT type, name, sql FROM sqlite_schema
        WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '\\_cf%' ESCAPE '\\'`,
    )
    .toArray();
  const virtual = items.filter((item) => item.sql.startsWith("CREATE VIRTUAL TABLE"));
  // A virtual table keeps its rows in tables that it makes itself.
  const isKept = ({ name }: Item) => !virtual.some((owner) => name.startsWith(`${owner.name}_`));
  const tables = items.filter((item) => item.type === "table" && isKept(item));
  for (const table of tables) yield `${table.sql};\n`;
  for (const table of tables.filter((one) => !virtual.includes(one))) {
    const insert = `INSERT INTO ${quoted(table.name)} VALUES(`;
    const lineOf = (row: readonly SqlStorageValue[]) =>
      `${insert}${row.map(literal).join(",")});\n`;
    // A table without rowid has no number to go on from, so it comes in one piece.
    if (/WITHOUT ROWID/iu.test(table.sql)) {
      yield [...sql.exec(`SELECT * FROM ${quoted(table.name)}`).raw()].map(lineOf).join("");
      continue;
    }
    for (let last = 0, more = true; more;) {
      const rows = [
        ...sql
          .exec(
            `SELECT rowid, * FROM ${quoted(table.name)} WHERE rowid > ? ORDER BY rowid LIMIT ?`,
            last,
            rowsAtOnce,
          )
          .raw(),
      ];
      more = rows.length === rowsAtOnce;
      last = Number(rows.at(-1)?.[0] ?? last);
      yield rows.map(([, ...row]) => lineOf(row)).join("");
    }
  }
  for (const item of items) if (item.type !== "table" && isKept(item)) yield `${item.sql};\n`;
}

/** Writes the dump into the bucket in parts of one size, as R2 wants them. */
async function writeCopy(bucket: R2Bucket, key: string, pieces: Iterable<string>) {
  const upload = await bucket.createMultipartUpload(key);
  const encoder = new TextEncoder();
  const parts: R2UploadedPart[] = [];
  let waiting: Uint8Array[] = [];
  let size = 0;
  const send = async (bytes: number) => {
    const whole = new Uint8Array(size);
    let at = 0;
    for (const chunk of waiting) {
      whole.set(chunk, at);
      at += chunk.byteLength;
    }
    parts.push(await upload.uploadPart(parts.length + 1, whole.subarray(0, bytes)));
    waiting = bytes < size ? [whole.subarray(bytes)] : [];
    size -= bytes;
  };
  try {
    for (const piece of pieces) {
      const chunk = encoder.encode(piece);
      waiting.push(chunk);
      size += chunk.byteLength;
      while (size >= partBytes) await send(partBytes);
    }
    // R2 takes no upload without a part.
    if (size > 0 || parts.length === 0) await send(size);
    await upload.complete(parts);
  } catch (error) {
    // Half of a copy is as secret as all of it.
    await upload.abort();
    throw error;
  }
}

/**
 * The one copy that the bucket can have. It is everybody's records as plain text, with the hashes
 * of their passwords, so the object never forgets that it is there. No address of the site serves
 * this folder: only a deployer's key reads it.
 */
interface Copy {
  readonly key: string;
  /** When the key that asked for it ends. Nobody can fetch the copy after that. */
  readonly until: number;
}
const copyNote = "pakshi/copy";

/** Deletes the copy that the object remembers, if `when` says so. */
const dropCopy = Effect.fnUntraced(function* (when: (copy: Copy) => boolean) {
  const { storage } = yield* SiteObject;
  const { FILES } = yield* Bindings;
  const known = storage.kv.get<Copy>(copyNote);
  if (!known || !when(known)) return;
  yield* Effect.promise(() => FILES.delete(known.key));
  // After the file, so that a deletion that stops halfway is tried again.
  storage.kv.delete(copyNote);
});

/**
 * Deletes a copy that nobody can fetch any more, as after a command that died before it did that
 * itself. The object's alarm asks for it.
 */
export const dropOldCopy = Effect.gen(function* () {
  const { storage } = yield* SiteObject;
  const now = yield* Clock.currentTimeMillis;
  yield* dropCopy(({ until }) => until <= now);
  const left = storage.kv.get<Copy>(copyNote);
  if (left) yield* Effect.promise(() => storage.setAlarm(left.until));
});

const copy = Effect.fnUntraced(function* (key: string) {
  const { storage, alone } = yield* SiteObject;
  const { FILES } = yield* Bindings;
  // A new backup takes the place of one that somebody else still fetches.
  yield* dropCopy(() => true);
  const takenAt = yield* Clock.currentTimeMillis;
  const made: Copy = {
    key: `${copiesFolder}${crypto.randomUUID()}.sql`,
    until: deployerKeyEnd(key),
  };
  // Before the first byte is there, and with an alarm, so that it goes whatever happens next.
  storage.kv.put(copyNote, made);
  const alarm = yield* Effect.promise(() => storage.getAlarm());
  if (alarm === null || alarm > made.until)
    yield* Effect.promise(() => storage.setAlarm(made.until));
  yield* Effect.promise(() => alone(() => writeCopy(FILES, made.key, dump(storage.sql))));
  return { key: made.key, takenAt };
});

const gone = HttpServerResponse.text("The database has no history of that time.", { status: 410 });

const momentAt = Effect.fnUntraced(function* (at: number) {
  const { storage } = yield* SiteObject;
  return yield* Effect.tryPromise(() => storage.getBookmarkForTime(at)).pipe(
    Effect.map((bookmark) => HttpServerResponse.jsonUnsafe({ bookmark })),
    Effect.orElseSucceed(() => gone),
  );
});

const goTo = Effect.fnUntraced(function* (bookmark: string) {
  const { storage, restart } = yield* SiteObject;
  yield* Effect.promise(() => storage.onNextSessionRestoreBookmark(bookmark));
  // The next request finds the database of that moment.
  yield* Effect.sync(restart);
});

export const databaseCalls = HttpApiBuilder.group(DeploymentApi, "database", (calls) =>
  calls
    .handle("ask", ({ payload }) => Effect.orDie(ask(payload.batch)))
    .handle("copy", ({ request }) => copy(request.headers["authorization"] ?? ""))
    .handle("dropCopy", ({ payload }) => dropCopy(({ key }) => key === payload.key))
    .handle("size", () =>
      Effect.map(SiteObject, ({ storage }) => ({ bytes: storage.sql.databaseSize })),
    )
    .handle("now", () =>
      Effect.flatMap(SiteObject, ({ storage }) =>
        Effect.promise(async () => ({ bookmark: await storage.getCurrentBookmark() })),
      ),
    )
    .handle("momentAt", ({ query }) => momentAt(query.at))
    .handle("goTo", ({ payload }) => goTo(payload.bookmark)),
);
