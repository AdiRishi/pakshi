import { type Fields, isPrivate, labelOf, permissionOn, sentByVisitors } from "@repo/definition";
import type { Reader } from "@repo/definition/texts";
import { isEmailAddress } from "@repo/definition/values";
import type { EmailRow } from "@repo/definition/wire";
import { cut, Email, type StaffReader } from "@repo/email";
import {
  changeWithin,
  fieldsWithin,
  filesIn,
  holdsMoney,
  keyOf,
  type Stored,
  textIn,
  textOf,
  withoutMoney,
} from "@repo/fields";
import { Files } from "@repo/files";
import { job } from "@repo/module/contract";
import {
  Call,
  Database,
  forEachStudioLanguage,
  Jobs,
  seesAmounts,
  Studio,
} from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";

import { publicField } from "../reading/audience.ts";
import { columnsOf, readSaved, type SavedRow, storedIn } from "../reading/rows.ts";
import { seenIn } from "../reading/scope.ts";
import { Collections, type ShownCollections } from "../schema/collections.ts";
import { type Collection, forStaffOf, type ShownCollection } from "../schema/layout.ts";
import { identifier } from "../schema/text.ts";
import { forStaff } from "../texts/staff/index.ts";
import { referencesIn } from "../titles/references.ts";
import { clockOf, nameReader, titleColumn, titleReader, titlesOf } from "../titles/title.ts";
import { answersIn } from "./answers.ts";
import { findForm } from "./gone.ts";
import { formEmail, type Notice } from "./notice.ts";
import { addressField } from "./reply-values.ts";
import { settingsOf, toldAbout } from "./settings.ts";

/** Tells the people in `notify` about one entry of a form. Staff only hear about it if they may read it. */
export const notifyJob = job("data.notify", {
  collection: Schema.String,
  id: Schema.String,
  communication: Schema.String,
});

/** The statement that starts it, for the batch that saves the entry. */
export const notifyAbout = Effect.fnUntraced(function* (collection: Collection, id: string) {
  const { name } = collection;
  const { release } = yield* Call;
  const to = toldAbout(collection, yield* settingsOf(name));
  if (!to.length || !release.definition.email) return [];
  const payload = { collection: name, id, communication: crypto.randomUUID() };
  return [yield* (yield* Jobs).save(notifyJob, payload, { key: id })];
});

/** The fields that an email may have, also inside a list. */
const openFields = (fields: Fields): Fields =>
  Object.fromEntries(
    Object.entries(fields).flatMap(([name, field]) => {
      if (isPrivate(field)) return [];
      return [[name, changeWithin(field, openFields)]];
    }),
  );

const hasPrivate = (fields: Fields): boolean =>
  Object.values(fields).some((field) => isPrivate(field) || fieldsWithin(field).some(hasPrivate));

/** What the visitor sent, without the private fields. So none of them is in the subject or in "Reply-To" either. */
function withoutPrivate({ fields, definition, ...collection }: ShownCollection): ShownCollection {
  const open = openFields(sentByVisitors(definition.fields));
  return {
    ...collection,
    definition: { ...definition, fields: open },
    fields: new Map([...fields].filter(([name]) => name in open)),
  };
}

/** An email can go to an address outside the team, so it has nothing that visitors can't see yet. */
const publishedCollections = Effect.gen(function* () {
  const [language] = (yield* Call).release.definition.languages;
  const all = yield* Effect.forEach(yield* Collections.forStaff, ([name, collection]) =>
    Effect.map(
      seenIn(collection, { language, fallback: true }),
      (seen) => [name, forStaffOf(seen, true, publicField)] as const,
    ),
  );
  return new Map(all);
});

interface Told {
  readonly collections: ShownCollections;
  readonly collection: ShownCollection;
  readonly row: SavedRow;
  readonly hasMore: boolean;
  readonly withAmounts: boolean;
}

/**
 * The email holds everything that isn't private, because whoever reads it on a phone wants to answer
 * at once. An amount is named and not told to somebody who sees none in Studio either.
 */
const describe = Effect.fnUntraced(function* (
  { collections, collection, row, hasMore, withAmounts }: Told,
  reader: Reader,
) {
  const { name, definition } = collection;
  const site = (yield* Call).release.definition;
  const clock = clockOf(reader.locale, site);
  const say = forStaff.in(reader);
  const stored = storedIn(collection, row);
  const titles = yield* titlesOf(
    collections,
    referencesIn(definition.fields, stored),
    site.languages[0],
    clock,
  );
  const ids = filesIn(definition.fields, stored, true).map((file) => file.id);
  const files = yield* (yield* Files).describe(ids, { private: true });
  const nameOf = nameReader(
    titles,
    [...files].map(([id, file]) => [id, `${file.name} (${say("notify.inStudio")})`]),
  );
  const reading = { ...clock, nameOf };
  const open = withAmounts ? definition.fields : withoutMoney(definition.fields);
  const answerIn = (fields: Fields, name: string) => {
    const field = fields[name];
    return field ? textIn(name, field, stored, reading) : "";
  };
  const lines = [
    ...Object.entries(definition.fields).map(([name, field]) => ({
      question: labelOf(name, field),
      answer: answerIn(open, name) || (answerIn(definition.fields, name) && say("notify.amount")),
    })),
    ...answersIn(stored),
  ].filter(({ answer }) => answer);
  const title = titleReader(collections, collection, clock)(row.title);
  const page = (yield* Studio).linkTo(
    `/records/${encodeURIComponent(name)}?open=${encodeURIComponent(String(row.id))}`,
  );
  const form = labelOf(name, definition);
  return {
    form,
    title: title ? forStaff.said("notify.title", { form, name: title }) : form,
    ...shorten(lines),
    hasMore,
    page,
  } satisfies Notice;
});

/** One answer, and all of them, so that an email takes them in every script. */
const [longest, longestAll] = [2_000, 20_000];

/** What an email has of the answers. The beginning of a very long one is enough to know what it is. */
function shorten(lines: readonly { readonly question: string; readonly answer: string }[]) {
  let room = longestAll;
  const answers: EmailRow[] = [];
  for (const { question, answer } of lines) {
    if (room <= 0) break;
    const shown = cut(answer, Math.min(longest, room));
    room -= question.length + shown.length;
    answers.push([question, shown]);
  }
  const isWhole =
    answers.length === lines.length &&
    answers.every(([, shown], index) => shown === lines[index]?.answer);
  return { answers, isShortened: !isWhole };
}

/** The visitor's address, so that an answer goes to them. */
function replyAddress(form: Collection, stored: Stored) {
  const email = addressField(form);
  const address = email ? textOf(stored[keyOf(email.name, email.field)]) : "";
  return isEmailAddress(address) ? address : undefined;
}

export const notify = Effect.fn("data.notify")(function* ({
  collection: name,
  id,
  communication,
}: typeof notifyJob.payloadSchema.Type) {
  const { sql } = yield* Database;
  yield* findForm(name);
  const form = (yield* Collections.forStaff).get(name);
  // Staff see nothing of it in Studio either.
  if (!form) return;
  const settings = yield* settingsOf(name);
  const to = toldAbout(form, settings);
  if (!to.length) return;
  const collection = withoutPrivate(form);
  const hasMore = hasPrivate(sentByVisitors(form.definition.fields));
  const { languages } = (yield* Call).release.definition;
  const collections = yield* publishedCollections;
  const column = yield* titleColumn(collections, collection, "e", languages[0]);
  const [row] = yield* readSaved(
    sql.unsafe(
      `SELECT ${columnsOf(collection, "e", true)}, 
        ${column.text} AS title
      FROM ${identifier(collection.table)} e WHERE e.id = ? AND e.deleted_at IS NULL`,
      [...column.values, id],
    ),
  );
  if (!row) return;
  const { release } = yield* Call;
  const noticesWith = Effect.fnUntraced(function* (withAmounts: boolean) {
    const told = { collections, collection, row, hasMore, withAmounts };
    return yield* Effect.all(yield* forEachStudioLanguage((reader) => describe(told, reader)));
  });
  const notices = yield* noticesWith(true);
  const hasAmounts = Object.values(collection.definition.fields).some(holdsMoney);
  const without = hasAmounts ? yield* noticesWith(false) : notices;
  const noticesFor = ({ permissions }: StaffReader) => {
    // Staff who see no amounts could else have them sent to another address of their own.
    if (permissions === null && settings.notify !== null) return without;
    return seesAmounts({ release, staff: permissions && { permissions } }) ? notices : without;
  };
  const replyTo = replyAddress(collection, storedIn(collection, row));
  const { tellStaff } = yield* Email;
  // One wrong address must not keep the others from hearing about it.
  const results = yield* Effect.forEach(to === "staff" ? ["staff"] : to, (address) =>
    Effect.exit(
      tellStaff(formEmail, noticesFor, {
        to: address,
        communication,
        source: { collection: name, id, field: null },
        needs: permissionOn(name, "read"),
        replyTo,
        secret: false,
        once: `data:notify:${id}:${address}`,
      }),
    ),
  );
  const failed = results.find(Exit.isFailure);
  if (failed) yield* failed;
});
