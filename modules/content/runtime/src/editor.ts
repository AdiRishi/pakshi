import type { Media } from "@pakshi/media-service";
import {
  defineJob,
  type Database,
  type InvocationServices,
  type Jobs,
  type Staff,
} from "@pakshi/runtime";
import { invalid } from "@repo/collections";
import type {
  Change,
  ContentOptions,
  Decision,
  Restore,
  Schedule,
  SiteWrite,
  Write,
} from "@repo/content-contract";
import {
  mediaReferences,
  titleField,
  validateValues,
  withDefaults,
  type Fields,
  type Problems,
  type Value,
  type Values,
} from "@repo/fields";
import { and, eq, ne, sql } from "drizzle-orm";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Schema from "effect/Schema";

import { openChange } from "./changes.js";
import {
  draftValues,
  loadSnapshots,
  readSnapshots,
  selectSnapshots,
  shownValues,
  toDraft,
  versionOf,
  type Snapshot,
} from "./drafts.js";
import type { Storage } from "./storage.js";
import { entries, isLive, revisions, schedules, type Live } from "./tables.js";
import {
  fromStored,
  liveValues,
  onlyLocalized,
  replaceStored,
  requiredDefaults,
  replaceWhole,
  storedNames,
  toStored,
  withoutImages,
  type Replace,
} from "./values.js";

/** Names a scheduled publication. It is only wanted while the schedule holds this revision. */
const Scheduled = Schema.Struct({
  collection: Schema.String,
  id: Schema.String,
  locale: Schema.String,
  revision: Schema.String,
});
type Scheduled = typeof Scheduled.Type;
export const PublishScheduled = defineJob("publish-scheduled", Scheduled);

type Operation =
  | {
      readonly action: "save";
      readonly input: Write;
      readonly key?: string | undefined;
      /** Site code can change the fields that staff only read. */
      readonly bySite?: true;
    }
  | { readonly action: "publish" | "withdraw" | "cancel"; readonly input: Decision }
  | { readonly action: "schedule"; readonly input: Schedule }
  | { readonly action: "restore"; readonly input: Restore }
  /** Carries out a schedule, or cancels it if it is no longer allowed. */
  | {
      readonly action: "due";
      readonly input: Omit<Scheduled, "collection">;
      readonly allowed: boolean;
      /** What stopped an earlier attempt to publish it. */
      readonly problems?: Problems | undefined;
    };

const problem = (name: string, code: string): Change => ({
  status: "invalid",
  errors: { [name]: code },
});

const isText = Schema.is(Schema.String);

/** Recorded as the author of a change that the site's own code made. */
export const siteActor = "site";

function references(fields: Fields, values: Values) {
  return Object.entries(fields).flatMap(([name, field]) => {
    const value = values[name];
    if (field.type !== "reference" || value == null) return [];
    return [value]
      .flat()
      .flatMap((id) => (isText(id) ? [{ name, collection: field.collection, id }] : []));
  });
}

const readOnlyIn = (fields: Fields) =>
  Object.keys(fields).filter((name) => fields[name]?.readOnly === true);

const pick = (values: Values, names: readonly string[]): Values =>
  Object.fromEntries(Object.entries(values).filter(([name]) => names.includes(name)));

/** The fields staff approved, under their storage keys, because the names may have changed. */
function reviewedFields({ fields }: Live, schedule: Snapshot["schedule"] | undefined): Fields {
  return Object.fromEntries(
    Object.entries(fields).filter(([key]) => schedule?.reviewed.includes(key)),
  );
}

export function openEditor(
  database: Database["Service"],
  storage: Storage,
  jobs: Jobs["Service"],
  staff: Staff["Service"],
  media: Media["Service"] | undefined,
  options: ContentOptions,
) {
  const { db, run, batch } = database;

  const find = Effect.fnUntraced(function* (collection: string, locale?: string) {
    if (!Object.hasOwn(options.collections, collection))
      return yield* invalid(`Unknown collection "${collection}".`);
    if (locale !== undefined && !options.locales.includes(locale))
      return yield* invalid(`This site has no language "${locale}".`);
    return options.collections[collection]?.fields ?? {};
  });

  const fieldsNow = (collection: string): Fields =>
    Object.hasOwn(options.collections, collection)
      ? (options.collections[collection]?.fields ?? {})
      : {};

  /** Names what an entry would still need to go live with the fields the site has now. */
  function lacking(collection: string, stored: Values) {
    const fields = fieldsNow(collection);
    const values = { ...requiredDefaults(fields), ...fromStored(fields, stored) };
    return validateValues(fields, values, true);
  }

  /** A schedule is checked under its storage keys. Staff know the fields by their names. */
  function named(collection: string, errors: Problems): Problems {
    const names = new Map(
      Object.entries(fieldsNow(collection)).flatMap(([name, field]) =>
        storedNames({ [name]: field }).map((key) => [key, name] as const),
      ),
    );
    return Object.fromEntries(
      Object.entries(errors).map(([path, code]) => {
        const [key = path, ...rest] = path.split(".");
        return [[names.get(key) ?? key, ...rest].join("."), code];
      }),
    );
  }

  /** Lists the references that point at no entry. */
  const dangling = Effect.fnUntraced(function* (fields: Fields, values: Values) {
    const wanted = references(fields, values);
    if (!wanted.length) return [];
    return yield* run(
      db.all<{ name: string; id: string }>(sql`SELECT wanted.value ->> 'name' AS name,
          wanted.value ->> 'id' AS id
        FROM json_each(${JSON.stringify(wanted)}) AS wanted
        WHERE NOT EXISTS (SELECT 1 FROM ${entries} WHERE ${and(
          sql`${entries.id} = wanted.value ->> 'id'`,
          sql`${entries.collection} = wanted.value ->> 'collection'`,
        )})`),
    );
  });

  const imagesIn = (fields: Fields, values: Values) =>
    [...mediaReferences(fields, values)].map(([path, id]) => ({ path, id }));

  /** An older revision can point at entries and images that staff have deleted since. */
  const withoutDeleted = Effect.fnUntraced(function* (fields: Fields, values: Values) {
    const deleted = Map.groupBy(yield* dangling(fields, values), ({ name }) => name);
    const shown = imagesIn(fields, values);
    const gone = shown.length && media ? yield* media.missing(shown) : new Set<string>();
    const present = gone.size ? withoutImages(fields, values, gone) : values;
    return Object.fromEntries(
      Object.entries(present).flatMap(([name, value]): [string, Value][] => {
        const entries = deleted.get(name);
        if (!entries) return [[name, value]];
        if (!Array.isArray(value)) return [];
        return [[name, value.filter((item) => !entries.some(({ id }) => id === item))]];
      }),
    );
  });

  /** Names each reference or image that points at nothing. */
  const missing = Effect.fnUntraced(function* (fields: Fields, values: Values) {
    const errors = new Map<string, string>();
    for (const { name } of yield* dangling(fields, values)) errors.set(name, "reference");
    const shown = imagesIn(fields, values);
    if (shown.length && media) {
      const unknown = yield* media.missing(shown);
      for (const { path, id } of shown) if (unknown.has(id)) errors.set(path, "media");
    }
    return Object.fromEntries(errors);
  });

  /** A new translation starts with what the live ones share, even in fields hidden from staff. */
  const inherited = Effect.fnUntraced(function* (stored: Live, id: string, live: Snapshot["live"]) {
    if (live) return live.values;
    const [peer] = yield* peers(stored, id, "");
    return peer ? toStored(onlyLocalized(stored.fields, false), peer.values) : {};
  });

  /** The other languages of an entry that visitors see. */
  const peers = Effect.fnUntraced(function* (stored: Live, id: string, locale: string) {
    const { table, links } = stored;
    const rows = yield* run(
      db
        .select()
        .from(table)
        .where(and(eq(table._entry, id), ne(table._locale, locale), isLive(table))),
    );
    return yield* Effect.forEach(rows, (row) =>
      Effect.gen(function* () {
        const linked = new Map<string, readonly string[]>();
        for (const [name, { table: link }] of links) {
          const targets = yield* run(
            db
              .select({ target: link.target })
              .from(link)
              .where(eq(link.record, row._revision))
              .orderBy(link.position),
          );
          linked.set(
            name,
            targets.map(({ target }) => target),
          );
        }
        return { locale: row._locale, values: liveValues(stored, row, linked) };
      }),
    );
  });

  /**
   * Brings a shared correction to every other live language, without publishing their drafts.
   * A schedule approved with the old shared values is cancelled, or it would undo this.
   */
  const correctPeers = Effect.fnUntraced(function* (
    change: ReturnType<typeof openChange>,
    stored: Live,
    id: string,
    locale: string,
    fields: Fields,
    data: Values,
    replace: Replace,
    filled: (values: Values) => Values,
  ) {
    const common = onlyLocalized(fields, false);
    if (!Object.keys(common).length) return;
    const correction = pick(data, storedNames(common));
    for (const peer of yield* peers(stored, id, locale)) {
      const next = filled(replace(common, peer.values, correction));
      if (!Equal.equals(next, filled(peer.values))) change.show(peer.locale, next, false);
    }
    const waiting = yield* run(
      db
        .select({ schedule: schedules, data: revisions.data })
        .from(schedules)
        .innerJoin(revisions, eq(revisions.id, schedules.revision))
        .where(and(eq(schedules.entry, id), ne(schedules.locale, locale))),
    );
    for (const { schedule, data: snapshot } of waiting) {
      const reviewed = Object.fromEntries(
        Object.entries(common).filter(([name, field]) =>
          storedNames({ [name]: field }).every((key) => schedule.reviewed.includes(key)),
        ),
      );
      const shown = (values: Values) => toStored(reviewed, fromStored(reviewed, filled(values)));
      if (!Equal.equals(shown(snapshot), shown(data))) change.cancel(schedule.locale, snapshot);
    }
  });

  const mutate = Effect.fnUntraced(function* (
    collection: string,
    operation: Operation,
    actor: string,
  ): Effect.fn.Return<Change, Error, InvocationServices> {
    const { action, input } = operation;
    const { locale } = input;
    // A schedule still runs while a rollback hides its collection or its language.
    const visible = action === "due" ? {} : yield* find(collection, locale);
    const stored = yield* storage.find(collection);
    if (!stored) return { status: "missing" };
    const id = input.id ?? crypto.randomUUID();
    const current =
      input.id === undefined
        ? undefined
        : (yield* loadSnapshots(database, stored, [id], locale)).get(id);
    if (input.id !== undefined && !current) return { status: "missing" };
    if (action === "due") {
      if (current?.schedule?.revision !== operation.input.revision) return { status: "missing" };
    } else if (current && (yield* versionOf(current, locale, visible)) !== operation.input.version)
      return { status: "conflict" };

    const fields = action === "due" ? reviewedFields(stored, current?.schedule) : visible;
    const publishes = action === "publish" || (action === "due" && operation.allowed);
    const cancels = action === "cancel" || (action === "due" && !operation.allowed);
    const now = yield* Clock.currentTimeMillis;
    const fixed = readOnlyIn(visible);
    let values: Values = current ? shownValues(fields, current) : withDefaults(fields, {});
    const kept = pick(values, fixed);
    let snapshot: Values | undefined;
    if (action === "save") {
      const refused = operation.bySite ? undefined : fixed.find((name) => name in input.data);
      if (refused !== undefined) return problem(refused, "readOnly");
      values = operation.bySite ? input.data : { ...input.data, ...kept };
    }
    if (action === "restore" || action === "due") {
      const [revision] = yield* run(
        db
          .select()
          .from(revisions)
          .where(
            and(
              eq(revisions.id, operation.input.revision),
              eq(revisions.entry, id),
              eq(revisions.locale, locale),
            ),
          ),
      );
      if (!revision) return { status: "missing" };
      snapshot = revision.data;
      values = fromStored(fields, snapshot);
      if (action === "restore") {
        const others = Object.entries(values).filter(([name]) => !fixed.includes(name));
        values = yield* withoutDeleted(fields, { ...Object.fromEntries(others), ...kept });
      }
    }
    if (action === "schedule" && operation.input.at <= now) return problem("at", "schedule");
    if (action === "cancel" && !current?.schedule) return { status: "missing" };
    const edits = action === "save" || action === "restore";
    if (edits || publishes || action === "schedule") {
      // What a schedule holds is checked below, with everything else that will be live.
      const errors = action === "due" ? {} : validateValues(fields, values, !edits);
      if (Object.keys(errors).length) return { status: "invalid", errors };
      const unknown = yield* missing(fields, values);
      if (Object.keys(unknown).length) return { status: "invalid", errors: unknown };
    }

    const running = fieldsNow(collection);
    const defaults = toStored(running, requiredDefaults(running));
    /** A missing value means the default, also in what an earlier release stored. */
    const filled = (values: Values): Values => ({ ...defaults, ...values });
    // A release can hide part of a group after staff approved it, so a schedule applies it whole.
    const [data, replace] =
      action === "due"
        ? [pick(filled(snapshot ?? {}), storedNames(fields)), replaceWhole]
        : [toStored(fields, values), replaceStored];
    const [shared, translated] = [false, true].map((localized) => {
      const part = onlyLocalized(fields, localized);
      const before = localized ? current?.translation : current?.entry.shared;
      if (!edits) return before ?? {};
      // A restored block can be one that the draft no longer has. Its hidden parts come along.
      const written = replaceStored(
        part,
        action === "restore" ? (snapshot ?? {}) : {},
        toStored(part, values),
      );
      const own = pick(written, storedNames(part));
      return replaceStored(part, before ?? {}, own);
    });
    const change = openChange(db, {
      stored,
      id,
      previous: current?.entry.version,
      shared: shared ?? {},
      createKey: operation.action === "save" ? operation.key : undefined,
      actor,
      now,
    });
    if (edits || publishes || action === "schedule") {
      change.pointAt(references(fields, values).map((target) => target.id));
      const shown = imagesIn(fields, values);
      if (shown.length && media) change.requires(media.present(shown));
    }
    const jobsToSave = [];
    if (edits) change.saveDraft(locale, translated ?? {}, action);
    else if (current) {
      const everything = draftValues(current);
      if (cancels)
        change.cancel(locale, everything, action === "due" ? operation.problems : undefined);
      if (action === "withdraw") change.withdraw(locale, everything);
      const live = () => inherited(stored, id, current.live);
      if (publishes) {
        const next = filled(replace(fields, yield* live(), data));
        const errors = action === "due" ? lacking(collection, next) : {};
        if (Object.keys(errors).length) return { status: "invalid", errors };
        change.publish(locale, next);
        yield* correctPeers(change, stored, id, locale, fields, data, replace, filled);
      }
      if (operation.action === "schedule") {
        const { at } = operation.input;
        const approved = replaceStored(fields, yield* live(), data);
        const revision = change.schedule(locale, approved, at, storedNames(fields));
        const due = { collection, id, locale, revision };
        jobsToSave.push(yield* jobs.save(PublishScheduled, due, { at: new Date(at) }));
      }
    }

    const [first, ...writes] = [...change.statements(), ...jobsToSave];
    const results = yield* batch([first, ...writes, ...selectSnapshots(db, stored, [id], locale)]);
    if (!results[0].length) {
      const unknown = edits || publishes ? yield* missing(fields, values) : {};
      if (Object.keys(unknown).length) return { status: "invalid", errors: unknown };
      if (publishes)
        for (const [name, field] of Object.entries(fields)) {
          const [key = name] = storedNames({ [name]: field });
          const other = change.taken(key, data[key] ?? null, locale);
          if (other && (yield* run(other.limit(1))).length) return problem(name, "unique");
        }
      return { status: "conflict" };
    }
    const [entry, translation, schedule, live, ...linked] = results.slice(writes.length + 1);
    const answers = [entry, translation, schedule, live, ...linked] as const;
    const saved = readSnapshots(stored, answers).get(id);
    if (!saved) return yield* Effect.fail(new Error("The saved draft is missing."));
    return { status: "saved", draft: yield* toDraft(collection, visible, locale, saved) };
  });

  const draft = Effect.fnUntraced(function* (collection: string, id: string, locale: string) {
    const fields = yield* find(collection, locale);
    const stored = yield* storage.find(collection);
    const found = stored && (yield* loadSnapshots(database, stored, [id], locale)).get(id);
    return found ? yield* toDraft(collection, fields, locale, found) : null;
  });

  /** What staff call these entries. One without a title in the default language is left out. */
  const titles = Effect.fnUntraced(function* ({
    collection,
    ids,
  }: {
    readonly collection: string;
    readonly ids: readonly string[];
  }) {
    const fields = fieldsNow(collection);
    const name = titleField(fields);
    const stored = yield* storage.find(collection);
    if (name === undefined || !stored) return [];
    const found = yield* loadSnapshots(database, stored, ids, options.defaultLocale);
    return [...found].flatMap(([id, snapshot]) => {
      const title = shownValues(fields, snapshot)[name];
      return isText(title) ? [{ id, title }] : [];
    });
  });

  /** Adds the titles, for the people who have to change these entries. */
  const describe = Effect.fnUntraced(function* (
    found: readonly { readonly collection: string; readonly id: string }[],
  ) {
    const named = new Map<string, string>();
    for (const [collection, entries] of Map.groupBy(found, (entry) => entry.collection))
      for (const { id, title } of yield* titles({ collection, ids: entries.map(({ id }) => id) }))
        named.set(id, title);
    return found.map(({ collection, id }) => ({ collection, id, title: named.get(id) ?? "" }));
  });

  /** Site code sends only what changes, and its own key keeps a repeated import from adding twice. */
  const saveForSite = Effect.fnUntraced(function* (
    collection: string,
    { locale, values, target, key }: SiteWrite,
  ): Effect.fn.Return<Change, Error, InvocationServices> {
    const fields = yield* find(collection, locale);
    if (target) {
      const current = yield* draft(collection, target.id, locale);
      if (!current) return { status: "missing" };
      const input = { ...target, locale, data: { ...current.data, ...values } };
      return yield* mutate(collection, { action: "save", input, bySite: true }, siteActor);
    }
    const input = { locale, data: withDefaults(fields, values) };
    const operation = { action: "save", input, key, bySite: true } as const;
    const result = yield* mutate(collection, operation, siteActor);
    if (result.status !== "conflict" || key === undefined) return result;
    const [known] = yield* run(
      db
        .select({ id: entries.id })
        .from(entries)
        .where(and(eq(entries.collection, collection), eq(entries.createKey, key))),
    );
    const existing = known && (yield* draft(collection, known.id, locale));
    return existing ? { status: "exists", draft: existing } : { status: "conflict" };
  });

  /** Publishes what staff scheduled, unless that has changed or its author lost access. */
  const runScheduled = Effect.fnUntraced(function* ({ collection, ...input }: Scheduled) {
    const [approved] = yield* run(
      db.select({ actor: revisions.actor }).from(revisions).where(eq(revisions.id, input.revision)),
    );
    if (!approved) return;
    let allowed = yield* staff.allows(approved.actor, "publish");
    let problems: Problems | undefined;
    for (let attempt = 0; attempt < 5; attempt++) {
      const result = yield* mutate(
        collection,
        { action: "due", input, allowed, problems },
        approved.actor,
      );
      if (result.status === "saved" || result.status === "missing") return;
      // The site's rules can refuse now what they accepted when staff approved it.
      if (result.status === "invalid") {
        allowed = false;
        problems = named(collection, result.errors);
      }
    }
    return yield* Effect.fail(new Error("The entry kept changing while it was being published."));
  });

  return { find, mutate, draft, titles, describe, saveForSite, runScheduled };
}
export type Editor = ReturnType<typeof openEditor>;
