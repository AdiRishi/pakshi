import { checkLocked, textOf, withHiddenValues } from "@repo/fields";
import { Call, Refusal, staffRefusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import type { Change as Asked, Row } from "../contract/index.ts";
import { filterFor } from "../reading/filter.ts";
import { keyCondition } from "../reading/get.ts";
import { replaceableLinks } from "../reading/references.ts";
import { isStaffWork, namesOnlyOf, ownerToWrite } from "../reading/scope.ts";
import { fieldsOf, isContent, type Collection } from "../schema/layout.ts";
import { forStaff } from "../texts/staff/index.ts";
import type { Change, Edit, Target } from "./changes.ts";
import { useFiles } from "./files.ts";
import { editOf, readEdit, readNew } from "./read-values.ts";
import { checkReaders } from "./readers.ts";
import { readStored } from "./replacement.ts";
import { staffTarget } from "./steps.ts";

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
  return yield* filterFor(collection, asked, "e");
});

export type WriteSource = "site" | "studio" | "import";

/** The deployer's import has an author for the activity log, but no Studio role. */
export const isStaffWrite = (call: Call["Service"], source: WriteSource | "account") =>
  isStaffWork(call) &&
  (source !== "import" || call.staff?.role !== undefined || call.pressedBy !== null);

/** `owner` is whom a record belongs to from now on. Only an import can give it to somebody else. */
export type AskedChange = Asked & { readonly owner?: string | null };

/** Checks one change of the site and makes it ready. */
export const readChange = Effect.fnUntraced(function* (
  collection: Collection,
  asked: AskedChange,
  source: WriteSource,
) {
  const { name, definition } = collection;
  if (isContent(definition))
    return yield* new Refusal({
      code: "invalid",
      message: `Only staff write ${name}, in Studio.`,
      fix: "If your code writes this, make the collection with records().",
      collection: name,
    });
  const account = yield* ownerToWrite(collection);
  const call = yield* Call;
  const { staff, pressedBy } = call;
  const scoped = source === "studio" && collection.staffScope;
  const pressed = pressedBy?.record;
  if (pressed?.scope) {
    if (
      !call.initiator ||
      source !== "site" ||
      asked.change !== "update" ||
      pressed.collection !== name ||
      pressed.id !== asked.id ||
      asked.if?.version !== pressed.scope.version ||
      !Object.keys(asked.values).length ||
      !collection.staffScope ||
      Object.hasOwn(asked.values, collection.staffScope.name)
    )
      return yield* staffRefusal("not_allowed", forStaff.said("onlySite"), { collection: name });
  } else if (
    collection.staffScope &&
    isStaffWrite(call, source) &&
    (pressedBy || source !== "studio" || asked.change === "upsert")
  )
    return yield* staffRefusal("not_allowed", forStaff.said("onlySite"), { collection: name });
  const where = scoped
    ? staffTarget(collection, asked.id, staff)
    : { text: "e.id = ?", values: [asked.id] };
  const target = { id: asked.id, where, account };
  const fields = fieldsOf(definition);

  switch (asked.change) {
    case "create": {
      const { accountId, rest } = yield* ownerIn(collection, asked.values, account);
      const values = yield* withHiddenValues(fields, rest, {});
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
        change: {
          change: "create",
          collection,
          record,
          mine,
          files: yield* useFiles(collection, record.id, record.values),
        } satisfies Change,
        saved: target,
      };
    }
    case "update": {
      const before = staff
        ? yield* readStored(collection, target, scoped ? textOf(asked.if?.version) : undefined)
        : {};
      const canReplace = source === "studio" ? yield* replaceableLinks(fields, before) : undefined;
      const values = yield* withHiddenValues(fields, asked.values, before, canReplace);
      const { edit: read, recheck } = yield* readEdit(collection, values, account);
      const { owner } = asked;
      const edit: Edit =
        owner === undefined
          ? read
          : { ...read, accountId: owner, fields: [...read.fields, "accountId"] };
      if (staff) {
        const after = { ...before, ...edit.values };
        if (scoped && before[scoped.key] !== after[scoped.key])
          return yield* staffRefusal("not_allowed", forStaff.said("onlySite"), {
            collection: name,
            fields: [scoped.name],
          });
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
          recheck,
          edit,
          files: yield* useFiles(collection, asked.id, edit.values),
        } satisfies Change,
        saved: target,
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
      const saved = { ...target };
      return {
        change: {
          change: "upsert",
          keyFields: Object.keys(asked.key),
          collection,
          target: found,
          saved,
          record,
          edit,
        } satisfies Change,
        saved,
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
      };
    }
  }
});
