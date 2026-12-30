import { invoiceAuthority } from "@repo/definition/wire";
import type { InputOf } from "@repo/module/contract";
import {
  Call,
  Database,
  Jobs,
  Refusal,
  RetryJob,
  rowsOf,
  tell,
  transaction,
} from "@repo/module/runtime";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";

import { type Fiscalisation, invoices } from "../contract/index.ts";
import type { Kept } from "../issuing/kept.ts";
import { keepJob, registerJob, resumeJob } from "../jobs.ts";
import { archive, findStored } from "./keep.ts";
import { askAuthority } from "./provider.ts";
import { isHeld } from "./restores.ts";

type Submission = InputOf<typeof invoices, "begin_registration">;
const refused = (message: string) => new Refusal({ code: "condition", message });

export const notifyAuthority = Effect.fnUntraced(function* ({
  id,
  once,
  issuer,
  source,
  sourceId,
  document,
}: Kept) {
  const answers = yield* tell(invoices, "issued", {
    id,
    once,
    issuer: issuer.id,
    source,
    sourceId,
    document,
  });
  const authorities = answers.flatMap(({ authority }) => authority ?? []);
  const provider = (yield* Call).release.definition.payments?.invoiceProvider;
  if (provider) authorities.push(invoiceAuthority(provider));
  if (authorities.length > 1) return yield* refused("Only one authority can register a document.");
  if (provider) {
    const work = yield* (yield* Jobs).save(
      registerJob,
      { id, number: document.number },
      { key: id },
    );
    yield* work;
  }
  return authorities[0];
});

const readOutstanding = rowsOf(resumeJob.payloadSchema);

/** Schedule each document separately so that an absent connection can't stop the restore. */
export const resumeRegistrations = Effect.gen(function* () {
  if (yield* isHeld) return;
  const { sql } = yield* Database;
  const { save } = yield* Jobs;
  const outstanding = yield* readOutstanding(sql`SELECT id, number FROM invoices_documents
    WHERE fiscal ->> 'status' IN ('pending', 'unknown')`);
  for (const entry of outstanding) yield* yield* save(resumeJob, entry, { key: entry.id });
});

const waitForNumbers = Effect.gen(function* () {
  if (yield* isHeld) return yield* Effect.die(new Error("Reconcile the restored series first."));
});

export const resumeRegistration = Effect.fnUntraced(function* ({
  id,
}: typeof resumeJob.payloadSchema.Type) {
  yield* waitForNumbers;
  const { sql } = yield* Database;
  const [stored] = yield* findStored(sql`id = ${id}`);
  if (stored?.fiscal?.status !== "pending" && stored?.fiscal?.status !== "unknown") return;
  const authority = yield* notifyAuthority(stored.content);
  if (authority !== stored.fiscal.authority)
    return yield* Effect.die(
      new Error(`Reconnect ${stored.fiscal.authority} to resume the registration.`),
    );
}, transaction);

const read = Effect.fnUntraced(function* ({ id, authority }: Submission) {
  yield* waitForNumbers;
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
  yield* archive(stored).pipe(Effect.catchTag("BucketDown", Effect.die));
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

export const registerDocument = Effect.fn("invoices.register")(function* ({
  id,
}: typeof registerJob.payloadSchema.Type) {
  const provider = (yield* Call).release.definition.payments?.invoiceProvider;
  if (!provider) return yield* new RetryJob({ message: "Reconnect the invoice provider." });
  const input = { id, authority: invoiceAuthority(provider) };
  const { action, submission } = yield* beginRegistration(input);
  if (action === "done") return;
  let result = action === "reconcile" ? yield* askAuthority(provider, { submission }) : null;
  if (!result || result.status === "absent") {
    const { content, fiscal } = yield* read(input);
    if (fiscal.status !== "unknown") return;
    result = yield* askAuthority(provider, { submission, document: content.document });
  }
  if (result.status === "pending" || result.status === "absent")
    return yield* new RetryJob({ message: "The authority has not confirmed registration." });
  yield* recordRegistration({ ...input, result });
});
