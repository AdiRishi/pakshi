import { readerOf } from "@repo/definition/texts";
import { isEmailAddress } from "@repo/definition/values";
import { Email, withAddresses } from "@repo/email";
import { keyOf, textOf } from "@repo/fields";
import { call } from "@repo/module/contract";
import { Call, Database, Jobs, Limits, log } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { columnsOf, readSaved, storedIn } from "../reading/rows.ts";
import { Collections } from "../schema/collections.ts";
import type { Collection } from "../schema/layout.ts";
import { identifier } from "../schema/text.ts";
import { clockOf } from "../titles/title.ts";
import { addressField, fillIn } from "./reply-values.ts";
import { inLanguage, settingsOf } from "./settings.ts";

/** Writes back to whoever filled in a form, in their language. */
export const replyJob = call("data.reply", {
  input: { collection: Schema.String, id: Schema.String, language: Schema.String },
  output: Schema.Void,
});

/** The statement that starts it, for the transaction that saves the answer. */
export const replyLater = Effect.fnUntraced(function* (
  collection: Collection,
  id: string,
  language: string,
) {
  const { name } = collection;
  const { email } = (yield* Call).release.definition;
  const { reply } = yield* settingsOf(name);
  if (!email || !addressField(collection) || !(yield* inLanguage(reply, language))) return [];
  const payload = { collection: name, id, language };
  return [yield* (yield* Jobs).save(replyJob, payload, { key: id })];
});

/** Whoever writes somebody else's address into a form must not fill their inbox. */
const mostADay = 3;

/** One inbox has many addresses: with something after a plus, and at Google with dots anywhere. */
function inboxOf(address: string) {
  const [local = "", domain = ""] = address.toLowerCase().split("@");
  const [name = ""] = local.split("+");
  return domain === "gmail.com" || domain === "googlemail.com"
    ? `${name.replaceAll(".", "")}@gmail.com`
    : `${name}@${domain}`;
}

export const reply = Effect.fn("data.reply")(function* ({
  collection: name,
  id,
  language,
}: typeof replyJob.payloadSchema.Type) {
  const { sql } = yield* Database;
  const form = (yield* (yield* Collections).all).get(name);
  const found = yield* inLanguage((yield* settingsOf(name)).reply, language);
  const address = form && addressField(form);
  if (!form || !found || !address) return;
  const [row] = yield* readSaved(
    sql.unsafe(
      `SELECT ${columnsOf(form, "e", true)} FROM ${identifier(form.table)} e
        WHERE e.id = ? AND e.deleted_at IS NULL`,
      [id],
    ),
  );
  if (!row) return;
  const stored = storedIn(form, row);
  const to = textOf(stored[keyOf(address.name, address.field)]);
  if (!isEmailAddress(to)) return;
  const limit = { name: ["form-reply", inboxOf(to)], most: mostADay, minutes: 24 * 60 };
  if (!(yield* (yield* Limits).take([limit])))
    return yield* log.warning(
      "Somebody had enough automatic replies today, so this one stays here",
    );
  const { definition } = (yield* Call).release;
  const clock = clockOf(readerOf(found.language, definition).locale, definition);
  const { subject, text } = fillIn(found.words, form, stored, clock);
  yield* (yield* Email).send({
    to,
    subject: /[\p{L}\p{N}]/u.test(subject) ? subject : definition.name,
    parts: [{ text: withAddresses(text) }],
    language: found.language,
    once: `data:reply:${id}`,
    secret: false,
  });
});
