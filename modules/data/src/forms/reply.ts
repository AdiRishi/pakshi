import { readerOf, type Reader } from "@repo/definition/texts";
import { inboxOf, isEmailAddress } from "@repo/definition/values";
import { Email, withAddresses, writeNamedReply } from "@repo/email";
import { textOf } from "@repo/fields";
import { job } from "@repo/module/contract";
import { Call, Database, Jobs, Limits, log } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { columnsOf, readSaved, storedIn } from "../reading/rows.ts";
import type { Collection } from "../schema/layout.ts";
import { identifier } from "../schema/text.ts";
import { clockOf } from "../titles/title.ts";
import { findForm, goneForm } from "./gone.ts";
import { addressField, fillIn } from "./reply-values.ts";
import { inLanguage, settingsOf } from "./settings.ts";

/** Writes back to whoever filled in a form, in their language. */
export const replyJob = job("data.reply", {
  collection: Schema.String,
  id: Schema.String,
  language: Schema.String,
});

const replyFor = Effect.fnUntraced(function* (form: Collection, language: string) {
  const { reply } = form.definition;
  if (reply === undefined) return yield* inLanguage((yield* settingsOf(form.name)).reply, language);
  return { message: reply, language };
});

/** The statement that starts it, for the transaction that saves the answer. */
export const replyLater = Effect.fnUntraced(function* (
  collection: Collection,
  id: string,
  language: string,
) {
  const { name } = collection;
  const { email } = (yield* Call).release.definition;
  if (!email || !addressField(collection) || !(yield* replyFor(collection, language))) return [];
  const payload = { collection: name, id, language };
  return [yield* (yield* Jobs).save(replyJob, payload, { key: id })];
});

/** Whoever writes somebody else's address into a form must not fill their inbox. */
const mostADay = 3;

export const reply = Effect.fn("data.reply")(function* ({
  collection: name,
  id,
  language,
}: typeof replyJob.payloadSchema.Type) {
  const { sql } = yield* Database;
  const form = yield* findForm(name);
  const found = yield* replyFor(form, language);
  // Staff can have turned the replies off since.
  if (!found) return;
  const address = addressField(form);
  if (!address) return yield* goneForm(name);
  const [row] = yield* readSaved(
    sql.unsafe(
      `SELECT ${columnsOf(form, "e", true)} FROM ${identifier(form.table)} e
        WHERE e.id = ? AND e.deleted_at IS NULL`,
      [id],
    ),
  );
  if (!row) return;
  const stored = storedIn(form, row);
  const to = textOf(stored[address.key]);
  if (!isEmailAddress(to)) return;
  const limit = { name: ["form-reply", inboxOf(to)], most: mostADay, minutes: 24 * 60 };
  if (!(yield* (yield* Limits).take([limit])))
    return yield* log.warning(
      "Somebody had enough automatic replies today, so this one stays here",
    );
  const { definition } = (yield* Call).release;
  const fill = <Place extends string>(words: Readonly<Record<Place, string>>, reader: Reader) =>
    fillIn(words, form, stored, clockOf(reader.locale, definition));
  const letter =
    "message" in found
      ? yield* writeNamedReply(found.message, found.language, fill)
      : plainReply(fill(found.words, readerOf(found.language, definition)).words, found.language);
  yield* (yield* Email).send({
    to,
    ...letter,
    source: { collection: name, id, field: address.key },
    subject: /[\p{L}\p{N}]/u.test(letter.subject) ? letter.subject : definition.name,
    once: `data:reply:${id}`,
    secret: false,
  });
});

function plainReply({ subject, text }: { subject: string; text: string }, language: string) {
  return { subject, parts: [{ text: withAddresses(text) }], language };
}
