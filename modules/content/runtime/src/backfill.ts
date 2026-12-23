import type { D1Database } from "@cloudflare/workers-types";
import { validateValues, type ContentConfig, type Value } from "@repo/content-contract";
import { storageKey } from "@repo/fields";
import { runBackfillBatch, type Backfill, type BackfillChange } from "@repo/migrations";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { changes } from "./changes.js";
import { readDraft, selectDraft, type DraftRow } from "./drafts.js";
import { collectionByKey } from "./schema.js";
import { missingReferences, storedValues } from "./values.js";

export interface ReferenceBackfill extends Backfill {
  readonly collection: string;
  readonly source: string;
  readonly reference: string;
  /** Shared text field on the referenced collection. */
  readonly match: string;
}

export interface ReferenceBatch {
  readonly id: string;
  readonly records: readonly { readonly id: string; readonly value: Value }[];
}

const lookup = Schema.Struct({
  id: Schema.NonEmptyString,
  match: Schema.NullOr(Schema.String.check(Schema.isPattern(/\S/u))),
});
export type ReferenceLookup = typeof lookup.Type;
const decode = Schema.decodeUnknownOption(Schema.Array(lookup), { onExcessProperty: "error" });

/** Dispatch to the Worker retained for this revision. Return one lookup per ID or a null match for staff review. */
export type InvokeReferenceTransform = (
  revision: string,
  batch: ReferenceBatch,
) => Promise<readonly ReferenceLookup[]>;

interface Match {
  value: string;
  id: string;
  matches: number;
}

async function findTargets(
  db: D1Database,
  target: string,
  field: string,
  requests: readonly ReferenceLookup[],
) {
  const { results } = await db
    .prepare(`SELECT json_extract(shared,?1) AS value, min(id) AS id, count(*) AS matches
      FROM content_entries WHERE collection=?2
        AND json_extract(shared,?1) IN (SELECT value FROM json_each(?3))
      GROUP BY json_extract(shared,?1)`)
    .bind("$." + field, target, JSON.stringify(requests.map(({ match }) => match)))
    .all<Match>();
  return new Map(results.map((row) => [row.value, row]));
}

/**
 * Process one batch of drafts. Writers must maintain the reference or clear it
 * when the source changes. Completion leaves live and scheduled revisions alone.
 */
export async function backfillReferences(
  db: D1Database,
  config: ContentConfig,
  job: ReferenceBackfill,
  invoke: InvokeReferenceTransform,
) {
  const { collection: name, source, reference, match } = job;
  const collection = config.collections[name];
  if (!collection || !Object.hasOwn(config.collections, name))
    throw new Error(`Unknown collection ${name} for backfill ${job.id}.`);
  const input = collection.fields[source];
  const field = collection.fields[reference];
  if (
    !input ||
    !Object.hasOwn(collection.fields, source) ||
    input.localized ||
    source === reference
  )
    throw new Error(`Backfill ${job.id} needs a separate shared source field.`);
  if (field?.type !== "reference" || field.localized || field.many || field.required)
    throw new Error(`Backfill ${job.id} needs an optional single shared reference.`);
  const target = field.collection;
  const lookupField = config.collections[target]?.fields[match];
  if (lookupField?.type !== "text" || lookupField.localized)
    throw new Error(`Backfill ${job.id} needs a shared text field on ${target}.`);

  const locale = config.defaultLocale;
  const referenceKey = storageKey(reference, field);
  const matchKey = storageKey(match, lookupField);
  const storage = collectionByKey(collection);
  const scope = [name, storageKey(source, input), referenceKey, target, matchKey, locale];
  return runBackfillBatch(db, job, scope, async ({ revision, after, limit }) => {
    const { results: rows } = await db
      .prepare(`${selectDraft(name)}
        AND e.id>?3 AND json_extract(e.shared,?4) IS NULL ORDER BY e.id LIMIT ?5`)
      .bind(locale, name, after, "$." + referenceKey, limit)
      .all<DraftRow>();
    if (!rows.length) return [];
    const drafts = await Promise.all(
      rows.map(async (previous) => ({
        previous,
        draft: await readDraft(name, collection.fields, locale, previous),
      })),
    );
    const records = drafts.map(({ draft: { id, data } }) => ({
      id,
      value: Object.hasOwn(data, source) ? (data[source] ?? null) : null,
    }));
    const response = decode(await invoke(revision, { id: job.id, records }));
    if (Option.isNone(response) || response.value.length !== rows.length)
      throw new Error(`Invalid results for backfill ${job.id}.`);
    const requests = new Map(response.value.map(({ id, match }) => [id, match]));
    const resolved = drafts.map(({ previous, draft }) => {
      const value = requests.get(previous.id);
      if (value === undefined)
        throw new Error(`Missing result for ${job.id} record ${previous.id}.`);
      return { previous, draft, value };
    });

    const targets = await findTargets(db, target, matchKey, response.value);
    const edits: BackfillChange[] = [];
    for (const { previous, value, draft } of resolved) {
      const { id } = previous;
      const result = value === null ? undefined : targets.get(value);
      if (!result || result.matches !== 1) {
        edits.push({
          kind: "pause",
          id,
          reason: value === null ? "review" : result ? "ambiguous" : "missing",
          current: db
            .prepare("SELECT 1 FROM content_entries WHERE id=? AND version=?")
            .bind(id, previous.version),
        });
        continue;
      }
      const data = { ...draft.data, [reference]: result.id };
      const errors = validateValues(collection.fields, data, false);
      if (
        Object.keys(errors).length ||
        Object.keys(await missingReferences(db, collection, data)).length
      )
        throw new Error(`Invalid draft for ${job.id} record ${id}.`);
      const { statements } = changes({
        db,
        collection: storage,
        name,
        id,
        previous,
        actor: "migration:" + job.id,
        edit: { locale, action: "save", data: storedValues(collection.fields, data) },
        match: { collection: target, field: matchKey, value: result.value, id: result.id },
      });
      edits.push({ kind: "save", id, statements });
    }
    return edits;
  });
}
