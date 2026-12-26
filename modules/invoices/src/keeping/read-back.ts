import { job } from "@repo/module/contract";
import { Database, Jobs, letOthersIn, transaction, log } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlSchema from "effect/sql/SqlSchema";

import { type Kept, saveKept } from "../issuing/kept.ts";
import { forStaff } from "../texts/staff/index.ts";
import { inBucket } from "./bucket.ts";
import { fileOf, folder, since } from "./files.ts";
import { Copy } from "./keep.ts";
import { answers, forgetBucket, hasSameBucket, newRestores } from "./restores.ts";

const readCopy = Schema.decodeEffect(Copy);
const day = 86_400_000;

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

/** Lists what the bucket has since a time, with the sizes. */
const listCopies = Effect.fnUntraced(function* (time: number) {
  const sizes = new Map<string, number>();
  let cursor: string | undefined;
  do {
    const options = { prefix: folder, startAfter: since(time), ...(cursor && { cursor }) };
    const page = yield* inBucket((bucket) => bucket.list(options));
    for (const { key, size } of page.objects) sizes.set(key, size);
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return sizes;
});

/** Brings one document back. `false` if nobody can read its copy. */
const bringBack = Effect.fnUntraced(function* (key: string, sizes: ReadonlyMap<string, number>) {
  const text = yield* inBucket(async (bucket) => (await bucket.get(key))?.text());
  if (text === undefined) return true;
  const copy = yield* Effect.result(readCopy(text));
  if (copy._tag === "Success") yield* saveCopy(copy.success, sizes);
  else yield* log.error("Nobody can read the copy of a document", copy.failure);
  return copy._tag === "Success";
});

const saveCopy = Effect.fnUntraced(function* (
  { kept, isRegistering, registration }: typeof Copy.Type,
  sizes: ReadonlyMap<string, number>,
) {
  const { sql } = yield* Database;
  const { id, issuerId, prefix, count, document } = kept;
  const { kind, number } = document;
  const [clash] = yield* findClash(kept);
  if (clash?.id === id) return;
  if (clash)
    return yield* (yield* Jobs).giveUp(
      sameNumberJob,
      { number },
      {
        key: id,
        error: `${id} and ${clash.id} are both ${number}.`,
        says: forStaff.said("sameNumber.advice"),
        canRunAgain: false,
      },
    );
  yield* saveKept(kept, {
    is_late: 0,
    registering: isRegistering ? 1 : 0,
    registration: registration && JSON.stringify(registration),
    copy_bytes: sizes.get(fileOf(kept, "json")) ?? null,
    pdf_bytes: sizes.get(fileOf(kept, "pdf")) ?? null,
  });
  yield* sql`INSERT INTO invoices_series (issuer_id, kind, prefix, next)
    VALUES (${issuerId}, ${kind}, ${prefix}, ${count + 1})
    ON CONFLICT DO UPDATE SET next = max(next, excluded.next)`;
}, transaction);

/**
 * Brings back the documents that were issued after the moment to which the database went back. Buyers
 * have them, so their numbers can't be given to anybody else. If the bucket can't have all of them,
 * or a copy is broken, staff have to say which numbers come next.
 */
export const readBack = Effect.gen(function* () {
  const restores = yield* newRestores;
  if (!restores.length) return;
  const { sql } = yield* Database;
  const isSame = yield* hasSameBucket;
  const oldest = Math.min(...restores.map(({ takenAt }) => takenAt));
  // A clock can be wrong by a little, and what the database has already is left as it is.
  const sizes = yield* listCopies(oldest - day);
  let isWhole = true;
  for (const key of sizes.keys()) {
    if (!key.endsWith(".json")) continue;
    isWhole = (yield* bringBack(key, sizes)) && isWhole;
    yield* letOthersIn;
  }
  // Also one that has never issued anything here, because it may have since the backup.
  const [issuer] = yield* sql`SELECT 1 FROM invoices_issuers LIMIT 1`;
  const isSure = isSame && isWhole;
  const asks = isSure ? answers.sure : issuer ? answers.asked : answers.said;
  if (!isSame) yield* forgetBucket;
  for (const { id } of restores)
    yield* sql`INSERT INTO invoices_read_back (restore_id, asks) VALUES (${id}, ${asks})
      ON CONFLICT DO NOTHING`;
});
