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
import { mediaReferences, validateValues, type Fields, type Values } from "@repo/fields";
import { and, eq, ne, sql } from "drizzle-orm";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Schema from "effect/Schema";

import { openChange } from "./changes.js";
import {
  draftValues,
  loadSnapshots,
  loadStored,
  readSnapshots,
  selectSnapshots,
  toDraft,
  versionOf,
  type Snapshot,
} from "./drafts.js";
import { entries, isLive, revisions, schedules, type Live } from "./tables.js";
import {
  fromStored,
  liveValues,
  onlyLocalized,
  replaceStored,
  storedNames,
  toStored,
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
  | { readonly action: "save"; readonly input: Write; readonly key?: string | undefined }
  | { readonly action: "publish" | "withdraw" | "cancel"; readonly input: Decision }
  | { readonly action: "schedule"; readonly input: Schedule }
  | { readonly action: "restore"; readonly input: Restore }
  /** Carries out a schedule, or cancels it if it is no longer allowed. */
  | {
      readonly action: "due";
      readonly input: Omit<Scheduled, "collection">;
      readonly allowed: boolean;
    };

const problem = (name: string, code: string): Change => ({
  status: "invalid",
  errors: { [name]: code },
});

const isId = Schema.is(Schema.String);

/** Recorded as the author of a change that the site's own code made. */
export const siteActor = "site";

function references(fields: Fields, values: Values) {
  return Object.entries(fields).flatMap(([name, field]) => {
    const value = values[name];
    if (field.type !== "reference" || value == null) return [];
    return [value]
      .flat()
      .flatMap((id) => (isId(id) ? [{ name, collection: field.collection, id }] : []));
  });
}

/** The fields staff approved, under their storage keys, because the names may have changed. */
function reviewedFields({ fields }: Live, schedule: Snapshot["schedule"] | undefined): Fields {
  return Object.fromEntries(
    Object.entries(fields).filter(([key]) => schedule?.reviewed.includes(key)),
  );
}

export function openEditor(
  database: Database["Service"],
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

  /** Names each reference or image that points at nothing. */
  const missing = Effect.fnUntraced(function* (fields: Fields, values: Values) {
    const errors = new Map<string, string>();
    const wanted = references(fields, values);
    if (wanted.length) {
      const unknown = yield* run(
        db.all<{ name: string }>(sql`SELECT wanted.value ->> 'name' AS name
          FROM json_each(${JSON.stringify(wanted)}) AS wanted
          WHERE NOT EXISTS (SELECT 1 FROM ${entries} WHERE ${and(
            sql`${entries.id} = wanted.value ->> 'id'`,
            sql`${entries.collection} = wanted.value ->> 'collection'`,
          )})`),
      );
      for (const { name } of unknown) errors.set(name, "reference");
    }
    const shown = mediaReferences(fields, values);
    if (shown.size && media) {
      const unknown = yield* media.missing([...shown.values()]);
      for (const [path, id] of shown) if (unknown.has(id)) errors.set(path, "media");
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
  ) {
    const common = onlyLocalized(fields, false);
    if (!Object.keys(common).length) return;
    const next = toStored(common, fromStored(common, data));
    for (const peer of yield* peers(stored, id, locale)) {
      if (!Equal.equals(toStored(common, fromStored(common, peer.values)), next))
        change.show(peer.locale, replaceStored(common, peer.values, next), false);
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
      const approved = toStored(reviewed, fromStored(reviewed, snapshot));
      if (!Equal.equals(approved, toStored(reviewed, fromStored(reviewed, data))))
        change.cancel(schedule.locale, snapshot);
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
    const stored = yield* loadStored(database, collection);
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
    let values: Values = current ? fromStored(fields, draftValues(current)) : {};
    if (action === "save") values = operation.input.data;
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
      values = fromStored(fields, revision.data);
    }
    if (action === "schedule" && operation.input.at <= now) return problem("at", "schedule");
    if (action === "cancel" && !current?.schedule) return { status: "missing" };
    const edits = action === "save" || action === "restore";
    if (edits || publishes || action === "schedule") {
      const errors = validateValues(fields, values, !edits);
      if (Object.keys(errors).length) return { status: "invalid", errors };
      const unknown = yield* missing(fields, values);
      if (Object.keys(unknown).length) return { status: "invalid", errors: unknown };
    }

    const data = toStored(fields, values);
    const [shared, translated] = [false, true].map((localized) => {
      const part = onlyLocalized(fields, localized);
      const before = localized ? current?.translation : current?.entry.shared;
      return edits ? replaceStored(part, before ?? {}, toStored(part, values)) : (before ?? {});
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
    const jobsToSave = [];
    if (edits) change.saveDraft(locale, translated ?? {}, action);
    else if (current) {
      const everything = draftValues(current);
      if (cancels) change.cancel(locale, everything);
      if (action === "withdraw") change.withdraw(locale, everything);
      const live = () => inherited(stored, id, current.live);
      if (publishes) {
        change.publish(locale, replaceStored(fields, yield* live(), data));
        yield* correctPeers(change, stored, id, locale, fields, data);
      }
      if (operation.action === "schedule") {
        const { at } = operation.input;
        const snapshot = replaceStored(fields, yield* live(), data);
        const revision = change.schedule(locale, snapshot, at, storedNames(fields));
        const due = { collection, id, locale, revision };
        jobsToSave.push(yield* jobs.save(PublishScheduled, due, { at: new Date(at) }));
      }
    }

    const [first, ...writes] = [...change.statements(), ...jobsToSave];
    const results = yield* batch([first, ...writes, ...selectSnapshots(db, stored, [id], locale)]);
    if (!results[0].length) {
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
    const stored = yield* loadStored(database, collection);
    const found = stored && (yield* loadSnapshots(database, stored, [id], locale)).get(id);
    return found ? yield* toDraft(collection, fields, locale, found) : null;
  });

  /** Site code sends only what changes, and its own key keeps a repeated import from adding twice. */
  const saveForSite = Effect.fnUntraced(function* (
    collection: string,
    { locale, values, target, key }: SiteWrite,
  ): Effect.fn.Return<Change, Error, InvocationServices> {
    yield* find(collection, locale);
    if (target) {
      const current = yield* draft(collection, target.id, locale);
      if (!current) return { status: "missing" };
      const input = { ...target, locale, data: { ...current.data, ...values } };
      return yield* mutate(collection, { action: "save", input }, siteActor);
    }
    const input = { locale, data: values };
    const result = yield* mutate(collection, { action: "save", input, key }, siteActor);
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
    for (let attempt = 0; attempt < 5; attempt++) {
      const { status } = yield* mutate(
        collection,
        { action: "due", input, allowed },
        approved.actor,
      );
      if (status === "saved" || status === "missing") return;
      // The site's rules can refuse now what they accepted when staff approved it.
      if (status === "invalid") allowed = false;
    }
    return yield* Effect.fail(new Error("The entry kept changing while it was being published."));
  });

  return { find, mutate, draft, saveForSite, runScheduled };
}
export type Editor = ReturnType<typeof openEditor>;
