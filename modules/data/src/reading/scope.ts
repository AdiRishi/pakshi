import { CurrentAccount } from "@repo/accounts";
import { type Permission, permissionOn } from "@repo/definition";
import type { Scalar } from "@repo/fields";
import {
  assignedRoles,
  Call,
  Database,
  mayDo,
  Refusal,
  seesAmounts,
  type StaffAccess,
} from "@repo/module/runtime";
import { directoriesOf } from "@repo/staff/runtime";
import * as Effect from "effect/Effect";

import { valueOf } from "../conditions/sql.ts";
import { forStaffOf, isContent, storedValue, tableOf, type Collection } from "../schema/layout.ts";
import { identifier, literal } from "../schema/text.ts";
import { visible } from "./rows.ts";

/** A part of a WHERE. `values` belong to the question marks in `text`. */
export interface Condition {
  readonly text: string;
  readonly values: readonly Scalar[];
  readonly byRow?: boolean;
}

export const sourceFor = (collection: Collection, condition: Condition) =>
  condition.byRow && collection.byRow ? collection.byRow : collection.source;

const all: Condition = { text: "1", values: [] };
const none: Condition = { text: "0", values: [] };

export const isStaffWork = ({ staff, pressedBy, actor }: Call["Service"]) =>
  staff !== null || pressedBy !== null || actor === "staff";

type StaffTarget =
  | string
  | { readonly target: string }
  | { readonly directoryId: string }
  | { readonly all: true };

type StaffNeeds = "read" | "edit" | readonly Permission[];

export function staffSelection(
  collection: Collection,
  row: StaffTarget,
  staff: StaffAccess | null,
  needs: StaffNeeds = "read",
): Condition {
  const values: Scalar[] = [];
  const text = staffCondition(collection, row, staff, needs, (value) => {
    values.push(value);
    return "?";
  });
  return { text, values };
}

/** Every statement checks the current assignments, role revision and live directory records. */
export function staffCondition(
  { name, staffScope }: Collection,
  row: StaffTarget | { readonly record: string },
  staff: StaffAccess | null,
  needs: StaffNeeds,
  bind: (value: string) => string,
): string {
  if (!staffScope) return "1";
  const { directory } = staffScope;
  const roles = assignedRoles(
    staff,
    directory,
    typeof needs === "string" ? permissionOn(name, needs) : needs,
  );
  const [first] = roles;
  if (!staff || !first) return "0";
  const roleIds = JSON.stringify(roles.map((one) => one.role));
  const assigned =
    () => `a.staff_id = ${bind(staff.id)} AND a.directory = ${bind(directory)} AND a.role IN (SELECT value FROM json_each(${bind(roleIds)}))
        AND (SELECT access_revision FROM staff_setup) = ${bind(first.revision)}`;
  if (typeof row !== "string" && "all" in row)
    return first.all
      ? `EXISTS (SELECT 1 FROM staff_assignments a WHERE a.target IS NULL AND ${assigned()})`
      : "0";
  const point = typeof row !== "string" && "record" in row;
  const source = point ? row.record : row;
  const value =
    typeof source === "string"
      ? storedValue(staffScope, source)
      : "directoryId" in source
        ? source.directoryId
        : bind(source.target);
  const targets = identifier(tableOf(directory, { made: "records" }));
  const join = first.all ? "a.target IS NULL" : "d.id = a.target";
  const eligible = `FROM staff_assignments a JOIN ${targets} d ON ${join}
      WHERE ${assigned()} AND d.deleted_at IS NULL AND d.held_until IS NULL`;
  // For a known record, look up its directory row even when All covers the entire directory.
  if (point) return `EXISTS (SELECT 1 ${eligible} AND d.id = ${value})`;
  return `${value} IN (
      SELECT d.id ${eligible})`;
}

/** A total spanning several assignments needs explicit All unless every target is named. */
export const canReadAt = Effect.fnUntraced(function* (
  collection: Collection,
  targets: readonly string[] | "all",
) {
  const { staff, initiator } = yield* Call;
  const { sql } = yield* Database;
  const access = staffSelection(
    collection,
    targets === "all" ? { all: true } : { directoryId: "asked.value" },
    staff ?? initiator ?? null,
  );
  const allowed = sql.unsafe(access.text, access.values);
  const [found] = yield* targets === "all"
    ? sql`SELECT 1 WHERE ${allowed}`
    : sql`SELECT 1 WHERE NOT EXISTS (
        SELECT 1 FROM json_each(${JSON.stringify(targets)}) asked WHERE NOT (${allowed}))`;
  return !!found;
});

export function selectionFor(
  collection: Collection,
  alias: string,
  call: Call["Service"],
): Condition {
  return isStaffWork(call)
    ? staffSelection(collection, alias, call.staff ?? call.initiator ?? null)
    : all;
}

/** An independent job and a visitor keep their own rules for linked records. */
export function linkedSelection(
  collection: Collection,
  alias: string,
  call: Call["Service"],
): Condition {
  if (!collection.staffScope || !isStaffWork(call)) return all;
  const access = selectionFor(collection, alias, call);
  return { text: `${visible(collection, alias)} AND ${access.text}`, values: access.values };
}

export function linkedIds(target: Collection, call: Call["Service"], kind?: "grants") {
  const access = linkedSelection(target, "linked", call);
  const text = `SELECT linked.id FROM ${target.source} linked WHERE ${access.text}`;
  if (kind !== "grants") return { text, values: access.values };
  // Only an access grant uses "all" as a collection-wide choice instead of a record ID.
  const whole = staffSelection(target, { all: true }, call.staff ?? call.initiator ?? null);
  return {
    text: `${text} AND linked.id <> 'all' UNION ALL SELECT 'all' WHERE ${whole.text}`,
    values: [...access.values, ...whole.values],
  };
}

/** Whether somebody asks for themselves. */
export const asksForThemselves = Effect.map(Call, ({ actor }) => actor === "visitor");

/** Whether a visitor also reads entries that aren't theirs to open. */
export const isForEverybody = ({ definition, latest }: Collection) =>
  isContent(definition) || latest !== undefined;

/** Nobody owns these, so only the business can say who may see or change one. */
const notTheirs = ({ name }: Collection, does: "reaches" | "writes") =>
  new Refusal({
    code: "invalid",
    message: `${name} has no owner, so only the business ${does} its records.`,
    fix: `Use site.system.data.${name}, and return only what this visitor may see. If each record belongs to the visitor who made it, add owned: true to ${name}.`,
    collection: name,
  });

/** The account whose records somebody writes. `null` for the business, which writes those of anybody. */
export const ownerToWrite = Effect.fnUntraced(function* (collection: Collection) {
  if (!(yield* asksForThemselves)) return null;
  if (!collection.definition.owned) return yield* notTheirs(collection, "writes");
  return yield* (yield* CurrentAccount).require;
});

/** No account has this ID, so nothing belongs to it. */
const nobody = "";

/**
 * Who names records and files in what they write. They may name the files that are their own and the
 * records that they may read, so nobody reaches what somebody else has by pointing at it. `null` for
 * the business, which names anybody's. Ask it only where the values come from whoever asks.
 */
export const namesOnlyOf = Effect.gen(function* () {
  if (!(yield* Call).visitor) return null;
  return (yield* (yield* CurrentAccount).id) ?? nobody;
});

/** What says whose a record is: its owner, and each person whom `readers` names. As SQL. */
export const readersOf = (collection: Collection, table: string): readonly string[] => [
  ...(collection.definition.owned ? [`${table}.account_id`] : []),
  ...(collection.definition.readers ?? []).map((name) => valueOf(collection, name, table)),
];

/**
 * Which records of a collection somebody may read. Content is for everybody, and so is what staff have
 * approved. Of the rest, a visitor gets their own and those that name them in `readers`, and none as
 * long as they aren't signed in.
 */
export const readableTo = Effect.fnUntraced(function* (
  collection: Collection,
  table: string,
  byLink = false,
  from?: Collection,
) {
  const { definition } = collection;
  const call = yield* Call;
  if (
    isStaffWork(call) &&
    (from?.staffScope?.directory === collection.name ||
      (call.initiator &&
        !call.pressedBy?.record &&
        directoriesOf(call.release.definition).has(collection.name))) &&
    !mayDo(call.staff ?? call.initiator ?? null, permissionOn(collection.name, "read"))
  )
    return none;
  if (collection.staffScope && isStaffWork(call)) return selectionFor(collection, table, call);
  // A private link bypasses visitor ownership, never a staff assignment.
  if (byLink || isContent(definition) || collection.latest || call.actor !== "visitor") return all;
  const people = readersOf(collection, table);
  if (!people.length) return yield* notTheirs(collection, "reaches");
  const account = yield* (yield* CurrentAccount).id;
  if (account === null) return none;
  return {
    text: `(${people.map((value) => `${value} = ?`).join(" OR ")})`,
    values: people.map(() => account),
  } satisfies Condition;
});

/** The language to read, which is the first one of the site unless somebody asks for another. */
export const chooseLanguage = Effect.fnUntraced(function* (asked: string | null) {
  const { languages } = (yield* Call).release.definition;
  const language = asked ?? languages[0];
  if (languages.includes(language)) return language;
  return yield* new Refusal({
    code: "invalid",
    message: `The site has no language "${language}". It has ${languages.join(", ")}.`,
  });
});

/** In which language somebody reads. */
export interface InLanguage {
  readonly language: string | null;
  /** Whether they also want what isn't published in it, in another one that it has. */
  readonly fallback?: boolean | undefined;
}

/** The languages in which an entry may come, the most wanted first. */
export const languagesFor = Effect.fnUntraced(function* ({ language, fallback }: InLanguage) {
  const first = yield* chooseLanguage(language);
  const { languages } = (yield* Call).release.definition;
  const others = fallback ? languages.filter((one) => one !== first) : [];
  return [first, ...others] as const;
});

/** What nobody learns of a record that everybody reads. */
export const ofTheOwner = ["accountId", "paymentId"];

/**
 * Of records that staff approve, everybody reads what they have approved, and a visitor can't look for
 * the records of somebody there. The latest versions are for their owner and the business.
 */
const versionOf = Effect.fnUntraced(function* (collection: Collection, isLatest: boolean) {
  const { name, approved } = collection;
  if (isLatest && !approved)
    return yield* new Refusal({
      code: "invalid",
      message: `${name} has only one version of each record, because nobody approves them.`,
      fix: `Read it without .latest, or add moderated: true to ${name}.`,
      collection: name,
    });
  if (isLatest || !approved) return collection;
  const isForThemselves = yield* asksForThemselves;
  const system = [...approved.system].filter(
    ([one]) => !isForThemselves || !ofTheOwner.includes(one),
  );
  return { ...approved, system: new Map(system), latest: collection } satisfies Collection;
});

/**
 * What a read sees of a collection. Every read of the site opens it here, and so it does with what the
 * references point at.
 *
 * Records come as staff approved them, or in their latest version with `isLatest`. That is never
 * passed on to what they point at.
 *
 * Content comes as a page in this language sees it: each entry once, in the first language that it has.
 * Each language is a query of its own, because SQLite then merges what an index has for each. With one
 * condition for all of them, it would read the whole collection for a page of 20.
 */
export const seenIn = Effect.fnUntraced(function* (
  collection: Collection,
  asked: InLanguage,
  isLatest = false,
) {
  const version = yield* versionOf(collection, isLatest);
  if (version.staffScope) {
    const call = yield* Call;
    const staff = call.staff ?? call.initiator;
    if (staff) return forStaffOf(version, seesAmounts({ staff, release: call.release }));
  }
  if (!isContent(collection.definition)) return version;
  const { source: everyLanguage } = collection;
  const languages = yield* languagesFor(asked);
  const from = (hint: string) => {
    const parts = languages.map((language, index, all) => {
      const before = all.slice(0, index).map(literal).join(", ");
      const isFirst = `NOT EXISTS (SELECT 1 FROM ${everyLanguage} b
      WHERE b.id = o.id AND b.language IN (${before}))`;
      return `SELECT ${collection.isPreview ? "" : "o.rowid AS row,"} o.* FROM ${everyLanguage} o${hint}
      WHERE o.language = ${literal(language)}${before && ` AND ${isFirst}`}`;
    });
    return `(${parts.join(" UNION ALL ")})`;
  };
  return {
    ...collection,
    source: from(""),
    byRow: from(" NOT INDEXED"),
    everyLanguage,
    readIn: languages[0],
  };
});

/** Which rows somebody may see at all. Every read of the site starts with this. */
export const scopeOf = Effect.fnUntraced(function* (collection: Collection, byLink = false) {
  // Everybody may see what is published.
  if (isContent(collection.definition)) return all;
  const { text, values } = yield* readableTo(collection, "e", byLink);
  return { text: `${visible(collection, "e")} AND ${text}`, values } satisfies Condition;
});
