import { labelOf, type Fields, permissionOn } from "@repo/definition";
import { Email, isAddress } from "@repo/email";
import { filesIn, keyOf, textIn, textOf, type Stored } from "@repo/fields";
import { Files } from "@repo/files";
import { call } from "@repo/module/contract";
import { Call, Database, Jobs, Studio, type TextLanguage } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";

import { columnsOf, storedIn, type SavedRow } from "../reading/rows.ts";
import { Collections } from "../schema/collections.ts";
import type { Collection } from "../schema/layout.ts";
import { identifier } from "../schema/text.ts";
import { referencesIn } from "../titles/references.ts";
import { clockOf, titleColumn, titleReader, titlesOf } from "../titles/title.ts";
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

const own = {
  en: {
    inStudio: "in Studio",
    open: "Open it in Studio:",
    more: "Some answers are only in Studio.",
    title: (form: string, name: string) => `${form}: ${name}`,
  },
  fr: {
    inStudio: "dans Studio",
    open: "À ouvrir dans Studio :",
    more: "Certaines réponses se trouvent seulement dans Studio.",
    title: (form: string, name: string) => `${form} : ${name}`,
  },
};

/** The fields that an email may have, also inside a list. */
const openFields = (fields: Fields): Fields =>
  Object.fromEntries(
    Object.entries(fields).flatMap(([name, field]) => {
      if ("private" in field && field.private) return [];
      return [
        [name, field.kind === "list" ? { ...field, fields: openFields(field.fields) } : field],
      ];
    }),
  );

const hasPrivate = (fields: Fields): boolean =>
  Object.values(fields).some(
    (field) =>
      ("private" in field && field.private === true) ||
      (field.kind === "list" && hasPrivate(field.fields)),
  );

/** The form without its private fields. So none of them is in the subject or in "Reply-To" either. */
function withoutPrivate({ fields, definition, ...collection }: Collection): Collection {
  const open = openFields(definition.fields);
  return {
    ...collection,
    definition: { ...definition, fields: open },
    fields: new Map([...fields].filter(([name]) => name in open)),
  };
}

/**
 * The email holds everything that isn't private, because whoever reads it on a phone wants to answer
 * at once.
 */
const compose = Effect.fnUntraced(function* (
  collection: Collection,
  isWhole: boolean,
  row: SavedRow,
  language: TextLanguage,
) {
  const { name, definition } = collection;
  const site = (yield* Call).release.definition;
  const clock = clockOf(language, site);
  const say = own[language];
  const stored = storedIn(collection, row);
  const collections = yield* (yield* Collections).all;
  const titles = yield* titlesOf(
    collections,
    referencesIn(definition.fields, stored),
    site.languages[0],
    clock,
  );
  const ids = filesIn(definition.fields, stored, true).map((file) => file.id);
  const files = yield* (yield* Files).describe(ids, { private: true });
  const names = new Map([
    ...titles.map(({ id, title }) => [id, title] as const),
    ...[...files].map(([id, file]) => [id, `${file.name} (${say.inStudio})`] as const),
  ]);
  const reading = { ...clock, nameOf: (id: string) => names.get(id) };
  const lines = [
    ...Object.entries(definition.fields).map(([field, options]) => ({
      question: labelOf(field, options),
      answer: textIn(field, options, stored, reading),
    })),
    ...answersIn(stored),
  ].filter(({ answer }) => answer);
  const title = titleReader(collections, collection, clock)(row.title);
  const page = (yield* Studio).linkTo(
    `/records/${encodeURIComponent(name)}?open=${encodeURIComponent(String(row.id))}`,
  );
  return {
    subject: title ? say.title(labelOf(name, definition), title) : labelOf(name, definition),
    text: [
      ...lines.map(({ question, answer }) => `${question}\n${answer}`),
      ...(isWhole ? [] : [say.more]),
      `${say.open}\n${page}`,
    ].join("\n\n"),
  };
});

/** The visitor's address, so that an answer goes to them. */
function replyAddress({ fields }: Collection, stored: Stored) {
  const email = [...fields.values()].find(
    ({ field }) => field.kind === "text" && field.format === "email",
  );
  const address = email ? textOf(stored[keyOf(email.name, email.field)]) : "";
  return isAddress(address) ? address : undefined;
}

export const notify = Effect.fn("data.notify")(function* ({
  collection: name,
  id,
}: typeof notifyJob.payloadSchema.Type) {
  const { sql } = yield* Database;
  const collections = yield* (yield* Collections).all;
  const form = collections.get(name);
  const to = form?.definition.notify;
  if (!form || !to) return;
  const collection = withoutPrivate(form);
  const isWhole = !hasPrivate(form.definition.fields);
  const { languages } = (yield* Call).release.definition;
  const [row] = yield* sql.unsafe<SavedRow>(
    `SELECT ${columnsOf(collection, "e", true)}, 
        ${titleColumn(collections, collection, "e", languages[0])} AS title
      FROM ${identifier(collection.table)} e WHERE e.id = ? AND e.deleted_at IS NULL`,
    [id],
  );
  if (!row) return;
  const texts = yield* Effect.all({
    en: compose(collection, isWhole, row, "en"),
    fr: compose(collection, isWhole, row, "fr"),
  });
  const replyTo = replyAddress(collection, storedIn(collection, row));
  const { sendToStaff } = yield* Email;
  // One wrong address must not keep the others from hearing about it.
  const results = yield* Effect.forEach(to === "staff" ? ["staff"] : to, (address) =>
    Effect.exit(
      sendToStaff({
        to: address,
        needs: permissionOn(name, "read"),
        texts,
        replyTo,
        secret: false,
        once: `data:notify:${id}:${address}`,
      }),
    ),
  );
  const failed = results.find(Exit.isFailure);
  if (failed) yield* failed;
});
