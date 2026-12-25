import { labelOf } from "@repo/definition";
import { Email, isAddress } from "@repo/email";
import { filesIn, keyOf, textIn, textOf } from "@repo/fields";
import { Files } from "@repo/files";
import { Call, Database, Jobs } from "@repo/runtime";
import { call } from "@repo/runtime/contract";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";

import { columnsOf, storedIn, type SavedRow } from "../reading/rows.ts";
import { Collections } from "../schema/collections.ts";
import type { Collection } from "../schema/layout.ts";
import { identifier } from "../schema/text.ts";
import { referencesIn } from "../titles/references.ts";
import { readersClock, titleColumn, titleFrom, titlesOf } from "../titles/title.ts";
import { answersIn } from "./answers.ts";

/** Tells the people in `notify` about one entry of a form. Staff only hear about it if they may read it. */
export const notifyJob = call("data.notify", {
  input: { collection: Schema.String, id: Schema.String },
  output: Schema.Void,
});

/** The statement that starts it, for the batch that saves the entry. */
export const notifyAbout = Effect.fnUntraced(function* (
  { name, definition }: Collection,
  id: string,
) {
  const { release } = yield* Call;
  if (!definition.notify || !release.definition.email) return [];
  return [yield* (yield* Jobs).save(notifyJob, { collection: name, id }, { key: id })];
});

/** The email holds everything, because whoever reads it on a phone wants to answer at once. */
const compose = Effect.fnUntraced(function* (collection: Collection, row: SavedRow) {
  const { name, definition, fields } = collection;
  const { timeZone, languages } = (yield* Call).release.definition;
  const stored = storedIn(collection, row);
  const collections = yield* (yield* Collections).all;
  const titles = yield* titlesOf(
    collections,
    referencesIn(definition.fields, stored),
    languages[0],
  );
  const ids = filesIn(definition.fields, stored, true).map((file) => file.id);
  const files = yield* (yield* Files).describe(ids, { private: true });
  const names = new Map([
    ...titles.map(({ id, title }) => [id, title] as const),
    ...[...files].map(([id, file]) => [id, `${file.name} (open it in Studio)`] as const),
  ]);
  const words = { timeZone, nameOf: (id: string) => names.get(id) };
  const lines = [
    ...Object.entries(definition.fields).map(([field, options]) => ({
      question: labelOf(field, options),
      answer: textIn(field, options, stored, words),
    })),
    ...answersIn(stored),
  ].filter(({ answer }) => answer);

  const email = [...fields.values()].find(
    ({ field }) => field.kind === "text" && field.format === "email",
  );
  const replyTo = email ? textOf(stored[keyOf(email.name, email.field)]) : "";
  const title = titleFrom(collection, row.title ?? null, yield* readersClock);
  return {
    subject: `${labelOf(name, definition)}: ${title}`,
    text: lines.map(({ question, answer }) => `${question}\n${answer}`).join("\n\n") || title,
    replyTo: isAddress(replyTo) ? replyTo : undefined,
  };
});

export const notify = Effect.fn("data.notify")(function* ({
  collection: name,
  id,
}: typeof notifyJob.payloadSchema.Type) {
  const { sql } = yield* Database;
  const collection = (yield* (yield* Collections).all).get(name);
  const to = collection?.definition.notify;
  if (!collection || !to) return;
  const [row] = yield* sql.unsafe<SavedRow>(
    `SELECT ${columnsOf(collection, "e", true)}, ${titleColumn(collection, "e")} AS title
      FROM ${identifier(collection.table)} e WHERE e.id = ? AND e.deleted_at IS NULL`,
    [id],
  );
  if (!row) return;
  const email = yield* compose(collection, row);
  const { send } = yield* Email;
  // One wrong address must not keep the others from hearing about it.
  const results = yield* Effect.forEach(to === "staff" ? ["staff"] : to, (address) =>
    Effect.exit(
      send({ ...email, to: address, area: "records", once: `data:notify:${id}:${address}` }),
    ),
  );
  const failed = results.find(Exit.isFailure);
  if (failed) yield* failed;
});
