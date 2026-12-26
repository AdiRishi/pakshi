import { checkLocked, namedFiles, withHiddenAmounts } from "@repo/fields";
import { Call, Database, Refusal, rowsOf } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { filterOf } from "../conditions/sql.ts";
import { readWhere } from "../conditions/tests.ts";
import type { Change as Asked, Row } from "../contract/index.ts";
import { keyCondition } from "../reading/get.ts";
import { namesOnlyOf, ownerToWrite, type Condition } from "../reading/scope.ts";
import { fieldsOf, isContent, type Collection } from "../schema/layout.ts";
import { identifier } from "../schema/text.ts";
import { forStaff } from "../texts/staff/index.ts";
import type { Change, Edit, NewRecord, Target } from "./changes.ts";
import { useFiles } from "./files.ts";
import { readStored } from "./lost-private.ts";
import { editOf, readEdit, readNew } from "./read-values.ts";
import { checkReaders } from "./readers.ts";
import { targeted } from "./steps.ts";

/** Takes `accountId` out of the values, where the site writes it for a record of an account. */
const ownerIn = Effect.fnUntraced(function* (
  collection: Collection,
  values: Row,
  account: string | null,
) {
  const { name, definition } = collection;
  if (!definition.owned) return { accountId: null, rest: values };
  const { accountId, ...rest } = values;
  if (account !== null && accountId === undefined) return { accountId: account, rest };
  // As a record is there whose account was deleted.
  if (account === null && accountId === null && definition.whenAccountDeleted === "keep")
    return { accountId: null, rest };
  const given = Option.getOrUndefined(Schema.decodeUnknownOption(Schema.NonEmptyString)(accountId));
  if (account === null && given !== undefined) return { accountId: given, rest };
  return yield* new Refusal({
    code: "invalid",
    message:
      account === null
        ? `${name}.accountId is required.`
        : `${name}.accountId is the visitor's own. Leave it out.`,
    says: forStaff.said("record.chooseOwner"),
    fix:
      account === null
        ? "Pass accountId, as site.system acts for nobody in particular."
        : "Leave it out.",
    collection: name,
    fields: ["accountId"],
  });
});

const readCondition = Effect.fnUntraced(function* (collection: Collection, asked: Row | null) {
  if (!asked) return null;
  const tests = yield* Effect.fromResult(readWhere(collection, asked));
  return filterOf(collection, tests, "e") satisfies Condition;
});

const byId = (id: string): Condition => ({ text: "e.id = ?", values: [id] });

/** `owner` is whom a record belongs to from now on. Only an import can give it to somebody else. */
export type AskedChange = Asked & { readonly owner?: string | null };

/** Checks one change of the site and makes it ready. */
export const readChange = Effect.fnUntraced(function* (collection: Collection, asked: AskedChange) {
  const { name, definition } = collection;
  if (isContent(definition))
    return yield* new Refusal({
      code: "invalid",
      message: `Only staff write ${name}, in Studio.`,
      fix: "If your code writes this, make the collection with records().",
      collection: name,
    });
  const account = yield* ownerToWrite(collection);
  const target: Target = { where: byId(asked.id), account };
  const fields = fieldsOf(definition);

  switch (asked.change) {
    case "create": {
      const { accountId, rest } = yield* ownerIn(collection, asked.values, account);
      const values = yield* withHiddenAmounts(fields, rest, {});
      // Pakshi saves a form as the business, and a visitor has filled it in.
      const mine = definition.made === "form" ? yield* namesOnlyOf : account;
      const fromApp =
        definition.made === "form" && (yield* Call).release.definition.accounts?.join === "app";
      const record = yield* readNew(
        collection,
        {
          id: asked.id,
          values,
          accountId: fromApp && mine ? mine : accountId,
        },
        mine,
      );
      yield* checkLocked(fields, {}, record.values, { mayBring: true });
      yield* checkReaders(collection, {}, record.values);
      return {
        change: { change: "create", collection, record, mine } satisfies Change,
        saved: target,
        files: yield* useFiles(collection, record.id, record.values),
      };
    }
    case "update": {
      const before = (yield* Call).staff ? yield* readStored(collection, target) : {};
      const values = yield* withHiddenAmounts(fields, asked.values, before);
      const read = yield* readEdit(collection, values, account);
      const { owner } = asked;
      const edit: Edit =
        owner === undefined
          ? read
          : { ...read, accountId: owner, fields: [...read.fields, "accountId"] };
      if ((yield* Call).staff) {
        const after = { ...before, ...edit.values };
        yield* checkLocked(fields, before, after, { mayBring: true });
        yield* checkReaders(collection, before, after);
      }
      const condition = yield* readCondition(collection, asked.if);
      return {
        change: {
          change: "update",
          collection,
          target,
          condition,
          edit,
          given: asked.values,
        } satisfies Change,
        saved: target,
        files: yield* useFiles(collection, asked.id, edit.values),
      };
    }
    case "upsert": {
      const found: Target = {
        where: yield* keyCondition(collection, asked.key, { language: null }),
        account,
      };
      const repeated = Object.keys(asked.values).find((field) => field in asked.key);
      if (repeated !== undefined)
        return yield* new Refusal({
          code: "invalid",
          message: `${name}.${repeated} is in the key and in the values. Leave it out of the values.`,
          collection: name,
          fields: [repeated],
        });
      const { accountId, rest } = yield* ownerIn(
        collection,
        { ...asked.values, ...asked.key },
        account,
      );
      const record = yield* readNew(collection, { id: asked.id, values: rest, accountId }, account);
      const edit = editOf(collection, record, Object.keys(asked.values));
      return {
        change: {
          change: "upsert",
          collection,
          target: found,
          record,
          edit,
          given: asked.values,
        } satisfies Change,
        saved: found,
        files: yield* useFiles(
          collection,
          yield* existingId(collection, found, record),
          record.values,
        ),
      };
    }
    case "delete": {
      const condition = yield* readCondition(collection, asked.if);
      return {
        change: {
          change: "delete",
          collection,
          target,
          condition,
          mayBeGone: false,
          evenIfUsed: false,
          forever: asked.forever === true,
        } satisfies Change,
        saved: null,
        files: [],
      };
    }
  }
});

const readId = rowsOf(Schema.Struct({ id: Schema.String }));

/** An upsert with a file has to know the record that will use it. */
const existingId = Effect.fnUntraced(function* (
  collection: Collection,
  target: Target,
  { id, values }: NewRecord,
) {
  if (!namedFiles(values).length) return id;
  const { sql } = yield* Database;
  const { text, values: bound } = targeted(target);
  const [row] = yield* readId(
    sql.unsafe(`SELECT e.id FROM ${identifier(collection.table)} e WHERE ${text}`, bound),
  );
  return row?.id ?? id;
});
