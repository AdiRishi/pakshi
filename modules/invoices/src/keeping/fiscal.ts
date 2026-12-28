import type { InputOf } from "@repo/module/contract";
import { Database, Jobs, Refusal, transaction } from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";

import type { Fiscalisation, invoices } from "../contract/index.ts";
import { keepJob } from "../jobs.ts";
import { archive, findStored } from "./keep.ts";
import { isHeld } from "./restores.ts";

type Submission = InputOf<typeof invoices, "begin_registration">;
const refused = (message: string) => new Refusal({ code: "condition", message });

const read = Effect.fnUntraced(function* ({ id, authority }: Submission) {
  if (yield* isHeld) return yield* refused("Reconcile the restored series first.");
  const { sql } = yield* Database;
  const [stored] = yield* findStored(sql`id = ${id}`);
  if (!stored || stored.fiscal?.authority !== authority)
    return yield* refused("This authority does not register that document.");
  return { ...stored, fiscal: stored.fiscal };
});

const save = Effect.fnUntraced(function* (id: string, number: string, fiscal: Fiscalisation) {
  const { sql } = yield* Database;
  yield* sql`UPDATE invoices_documents SET fiscal = ${JSON.stringify(fiscal)}, copy_bytes = NULL WHERE id = ${id}`;
  const work = yield* (yield* Jobs).save(keepJob, { id, number }, { key: id });
  yield* work;
});

const claim = Effect.fnUntraced(function* (input: Submission) {
  const stored = yield* read(input);
  const { fiscal } = stored;
  if (fiscal.status !== "pending")
    return { action: fiscal.status === "unknown" ? "reconcile" : "done", stored } as const;
  const unknown = { ...fiscal, status: "unknown", at: yield* Clock.currentTimeMillis } as const;
  yield* save(stored.id, stored.content.document.number, unknown);
  return { action: "submit", stored: { ...stored, fiscal: unknown, copy_bytes: null } } as const;
}, transaction);

export const beginRegistration = Effect.fn("invoices.beginRegistration")(function* (
  input: Submission,
) {
  const { action, stored } = yield* claim(input);
  yield* archive(stored).pipe(
    Effect.catchTag("BucketDown", () => refused("Archive the document before submitting it.")),
  );
  return { action, submission: stored.id };
});

export const recordRegistration = Effect.fn("invoices.recordRegistration")(function* (
  input: InputOf<typeof invoices, "record_registration">,
) {
  const { fiscal, id, content } = yield* read(input);
  const answer = { ...input.result, authority: fiscal.authority, submission: id };
  if (fiscal.status !== "unknown") {
    if (Equal.equals(fiscal, { ...answer, at: fiscal.at })) return;
    return yield* refused("This answer does not match an outstanding submission.");
  }
  yield* save(id, content.document.number, { ...answer, at: yield* Clock.currentTimeMillis });
}, transaction);
