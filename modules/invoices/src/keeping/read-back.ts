import { job } from "@repo/module/contract";
import { Database, Jobs, letOthersIn, transaction, log, rowsOf } from "@repo/module/runtime";
import * as Arr from "effect/Array";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlSchema from "effect/sql/SqlSchema";

import { type Kept, saveKept } from "../issuing/kept.ts";
import { forStaff } from "../texts/staff/index.ts";
import { todayOf } from "../today.ts";
import { inBucket } from "./bucket.ts";
import { copyOf, fileOf, folder, filesInSql } from "./files.ts";
import { resumeRegistrations } from "./fiscal.ts";
import { Copy, findStored } from "./keep.ts";
import { register, restoreSeries } from "./register.ts";
import { answers, forgetBucket, hasSameBucket, newRestores } from "./restores.ts";

const readCopy = Schema.decodeEffect(Copy);
const readFiles = rowsOf(Schema.Struct({ key: Schema.String, bytes: Schema.Int }));

/** Never runs. It is only there for staff to read. */
export const sameNumberJob = job("invoices.same_number", { number: Schema.String });

const Clash = Schema.Struct({ id: Schema.String });

/** Another document that has the number of this one, or was asked for under the same name. */
const findClash = Effect.fnUntraced(function* ({ once, document }: Kept) {
  const { sql } = yield* Database;
  const read = SqlSchema.findAll({
    Request: Schema.Void,
    Result: Clash,
    execute: () => sql`SELECT id FROM invoices_documents
      WHERE once = ${once} OR number = ${document.number}`,
  });
  return yield* read();
});

/** Lists the archived versions and PDFs with their sizes. */
const listCopies = Effect.gen(function* () {
  const sizes = new Map<string, number>();
  let cursor: string | undefined;
  do {
    const options = { prefix: folder, ...(cursor && { cursor }) };
    const page = yield* inBucket((bucket) => bucket.list(options));
    for (const { key, size } of page.objects) sizes.set(key, size);
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return sizes;
});

/** Brings one document back. `false` if nobody can read its copy. */
const bringBack = Effect.fnUntraced(function* (key: string, sizes: ReadonlyMap<string, number>) {
  const text = yield* inBucket(async (bucket) => (await bucket.get(key))?.text());
  if (text === undefined) return false;
  const copy = yield* Effect.result(readCopy(text));
  if (copy._tag === "Failure") {
    yield* log.error("Nobody can read the copy of a document", copy.failure);
    return false;
  }
  if (key !== copyOf(copy.success.kept, copy.success.fiscal)) return false;
  return yield* saveCopy(copy.success, sizes);
});

const saveCopy = Effect.fnUntraced(function* (
  { kept, fiscal }: typeof Copy.Type,
  sizes: ReadonlyMap<string, number>,
) {
  const { sql } = yield* Database;
  const {
    id,
    issuer: { id: issuerId },
    prefix,
    count,
    document,
  } = kept;
  const { kind, number } = document;
  if (kept.keepUntil <= (yield* todayOf(kept.issuer))) return true;
  const [clash] = yield* findClash(kept);
  const restored = {
    fiscal: fiscal && JSON.stringify(fiscal),
    copy_bytes: sizes.get(copyOf(kept, fiscal)) ?? null,
    pdf_bytes: sizes.get(fileOf(kept, "pdf")) ?? null,
  };
  if (clash?.id === id) {
    const [local] = yield* findStored(sql`id = ${id}`);
    if (!local || local.content.secret !== kept.secret) return false;
    const before = local.fiscal?.status;
    const after = fiscal?.status;
    if (
      before === after ||
      (before === "pending" && after !== undefined) ||
      (before === "unknown" && (after === "accepted" || after === "rejected"))
    ) {
      yield* sql`UPDATE invoices_documents SET ${sql.update(restored)} WHERE id = ${id}`;
    }
    return true;
  }
  if (clash) {
    yield* (yield* Jobs).giveUp(
      sameNumberJob,
      { number },
      {
        key: id,
        error: `${id} and ${clash.id} are both ${number}.`,
        says: forStaff.said("sameNumber.advice"),
        canRunAgain: false,
      },
    );
    return false;
  }
  yield* saveKept(kept, { is_late: 0, ...restored });
  yield* sql`INSERT INTO invoices_series (issuer_id, kind, prefix, next)
    VALUES (${issuerId}, ${kind}, ${prefix}, ${count + 1})
    ON CONFLICT DO UPDATE SET next = max(next, excluded.next)`;
  return true;
}, transaction);

/**
 * Brings back the documents that were issued after the moment to which the database went back. Buyers
 * have them, so their numbers can't be given to anybody else. If the bucket can't have all of them,
 * or a copy is broken, staff have to say which numbers come next.
 */
export const readBack = Effect.gen(function* () {
  const restores = yield* newRestores;
  if (!Arr.isReadonlyArrayNonEmpty(restores)) return;
  const { sql } = yield* Database;
  const isSame = yield* hasSameBucket;
  // A fiscal answer may arrive years after the original number was reserved.
  const sizes = yield* listCopies;
  let isWhole = [...sizes.keys()].some((key) => key.endsWith(".json"));
  const verified = new Set<string>();
  for (const { key, bytes } of yield* readFiles(sql.unsafe<object>(filesInSql))) {
    if (!key.endsWith(".json")) continue;
    if (sizes.get(key) === bytes) verified.add(key);
    else isWhole = false;
  }
  for (const key of sizes.keys()) {
    if (key.startsWith(register) || !key.endsWith(".json") || verified.has(key)) continue;
    isWhole = (yield* bringBack(key, sizes)) && isWhole;
    yield* letOthersIn;
  }
  const now = yield* Clock.currentTimeMillis;
  for (const key of sizes.keys())
    if (key.startsWith(register)) isWhole = (yield* restoreSeries(key, now)) && isWhole;
  // Also one that has never issued anything here, because it may have since the backup.
  const [issuer] =
    yield* sql`SELECT 1 FROM invoices_issuers WHERE until IS NULL OR EXISTS (SELECT 1 FROM invoices_series WHERE issuer_id = invoices_issuers.id) LIMIT 1`;
  const isSure = isSame && isWhole;
  const asks = isSure ? answers.sure : issuer ? answers.asked : answers.said;
  const rows = Arr.map(restores, ({ id }) => ({ restore_id: id, asks }));
  yield* transaction(
    Effect.gen(function* () {
      const added = yield* sql`INSERT INTO invoices_read_back ${sql.insert(rows)}
        ON CONFLICT DO NOTHING RETURNING restore_id`;
      if (!added.length) return;
      if (!isSame) yield* forgetBucket;
      yield* resumeRegistrations;
    }),
  );
});
