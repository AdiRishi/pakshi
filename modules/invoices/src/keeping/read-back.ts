import { job } from "@repo/module/contract";
import { Bucket, Database, Jobs, letOthersIn } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlSchema from "effect/sql/SqlSchema";

import { type Kept, saveKept } from "../issuing/kept.ts";
import { forStaff } from "../texts/staff/index.ts";
import { fileOf, folder, since } from "./files.ts";
import { Copy } from "./keep.ts";
import { newRestores } from "./restores.ts";

const readCopy = Schema.decodeEffect(Copy);
const day = 86_400_000;

/** Never runs. It is only there for staff to read. */
export const sameNumberJob = job("invoices.same_number", { number: Schema.String });

const Clash = Schema.Struct({ id: Schema.String });

/** Another document that took the place of this one while the database didn't know it. */
const findClash = Effect.fnUntraced(function* ({ once, issuerId, prefix, count, document }: Kept) {
  const { sql } = yield* Database;
  const read = SqlSchema.findAll({
    Request: Schema.Void,
    Result: Clash,
    execute: () => sql`SELECT id FROM invoices_documents WHERE once = ${once} OR (
      issuer_id = ${issuerId} AND kind = ${document.kind} AND prefix = ${prefix} AND count = ${count})`,
  });
  return yield* read();
});

/** Lists what the bucket has since a time, with the sizes. */
const listCopies = Effect.fnUntraced(function* (time: number) {
  const bucket = yield* Bucket;
  const sizes = new Map<string, number>();
  let cursor: string | undefined;
  do {
    const page = yield* Effect.promise(() =>
      bucket.list({ prefix: folder, startAfter: since(time), ...(cursor && { cursor }) }),
    );
    for (const { key, size } of page.objects) sizes.set(key, size);
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return sizes;
});

const bringBack = Effect.fnUntraced(function* (key: string, sizes: ReadonlyMap<string, number>) {
  const { sql, transaction } = yield* Database;
  const bucket = yield* Bucket;
  const found = yield* Effect.promise(() => bucket.get(key));
  if (!found) return;
  const text = yield* Effect.promise(() => found.text());
  const { kept, isRegistering, registration } = yield* Effect.orDie(readCopy(text));
  const { id, issuerId, prefix, count, document } = kept;
  const { kind, number } = document;
  yield* transaction(
    Effect.gen(function* () {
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
        registering: isRegistering ? 1 : 0,
        registration: registration && JSON.stringify(registration),
        copy_bytes: sizes.get(key) ?? null,
        pdf_bytes: sizes.get(fileOf(kept, "pdf")) ?? null,
      });
      yield* sql`INSERT INTO invoices_series (issuer_id, kind, prefix, next)
        VALUES (${issuerId}, ${kind}, ${prefix}, ${count + 1})
        ON CONFLICT DO UPDATE SET next = max(next, excluded.next)`;
    }),
  );
});

/**
 * Brings back the documents that were issued after the moment to which the database went back. Buyers
 * have them, so their numbers can't be given to anybody else.
 */
export const readBack = Effect.gen(function* () {
  const restores = yield* newRestores;
  if (!restores.length) return;
  const { sql } = yield* Database;
  const oldest = Math.min(...restores.map(({ takenAt }) => takenAt));
  // A clock can be wrong by a little, and what the database has already is left as it is.
  const sizes = yield* listCopies(oldest - day);
  for (const key of sizes.keys()) {
    if (!key.endsWith(".json")) continue;
    yield* bringBack(key, sizes);
    yield* letOthersIn;
  }
  for (const { id } of restores)
    yield* sql`INSERT INTO invoices_read_back (restore_id) VALUES (${id}) ON CONFLICT DO NOTHING`;
});
