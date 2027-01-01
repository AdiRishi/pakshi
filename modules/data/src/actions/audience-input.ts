import { Accounts } from "@repo/accounts";
import { permissionOn } from "@repo/definition";
import { type Json, ownerOf } from "@repo/definition/wire";
import { refuseProblems } from "@repo/fields";
import { Files } from "@repo/files";
import { decodeInput } from "@repo/module/contract";
import {
  asksForCode,
  asStaff,
  Call,
  checkRights,
  checkSecondStep,
  Database,
  mayDo,
  mayWork,
  Refusal,
  type Staff,
} from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import {
  audienceAccess,
  audienceNeeds,
  type AudienceReader,
  audienceSource,
} from "../reading/audience.ts";
import { staffSelection } from "../reading/scope.ts";
import { Collections, type ShownCollections } from "../schema/collections.ts";
import { people, referencesIn } from "../titles/references.ts";
import { readFields, showFields } from "./fill-in.ts";

export const unavailableInput = () =>
  new Refusal({ code: "not_allowed", message: "This audience input isn't available." });

export function audienceTarget(
  collections: ShownCollections,
  reader: AudienceReader,
  name: string,
) {
  const { audience, staff } = reader;
  const target = collections.get(name);
  if (!target || ownerOf(name).extension !== ownerOf(audience.name).extension) return;
  const source = audience.kind === "collection" ? collections.get(audience.collection) : undefined;
  // A source assignment can name its directory target without opening the whole directory.
  if (source?.staffScope?.directory === name) {
    const allowed = staffSelection(
      source,
      { directoryId: "e.id" },
      staff,
      audienceNeeds(source, audience),
    );
    return { target, allowed };
  }
  const needs = target.staffScope ? audienceNeeds(target, audience) : permissionOn(name, "read");
  if (!mayWork(staff, needs, target.staffScope?.directory)) return;
  return { target, allowed: audienceAccess(reader)(target, "e") };
}

export const checkAudienceReferences = Effect.fnUntraced(function* (reader: AudienceReader) {
  const { staff, references } = reader;
  if (!references.length) return;
  const { sql } = yield* Database;
  const collections = yield* Collections.forStaff;
  for (const [name, group] of Map.groupBy(references, ({ to }) => to)) {
    const ids = group.map(({ id }) => id);
    if (name === people) {
      if (!mayDo(staff, "people.read")) return yield* unavailableInput();
      const known = yield* (yield* Accounts)
        .titles(ids)
        .pipe(Effect.updateService(Call, (call) => ({ ...call, ...asStaff(staff) })));
      if (ids.some((id) => !known.has(id))) return yield* unavailableInput();
      continue;
    }
    const choice = audienceTarget(collections, reader, name);
    if (!choice) return yield* unavailableInput();
    const { target, allowed } = choice;
    const missing = yield* sql`SELECT 1 FROM json_each(${JSON.stringify(ids)}) asked
      WHERE NOT EXISTS (SELECT 1 FROM ${sql(target.approved?.table ?? target.table)} e
        WHERE e.id = asked.value AND ${sql.unsafe(allowed.text, allowed.values)}) LIMIT 1`;
    if (missing.length) return yield* unavailableInput();
  }
});

const readInput = decodeInput(Schema.JsonObject);

export const audienceInput = Effect.fnUntraced(function* (
  staff: Staff,
  audience: AudienceReader["audience"],
  given: Json,
) {
  // A custom callback has no declared source against which to check an assignment.
  const source =
    audience.kind === "collection"
      ? yield* audienceSource(audience.collection, audience, staff)
      : undefined;
  if (!source?.staffScope) yield* checkRights(staff, audience.needs);
  else if (audienceNeeds(source, audience).some(asksForCode)) yield* checkSecondStep(staff);
  const { stored, problems } = yield* readFields(audience.input, yield* readInput(given)).pipe(
    Effect.updateService(Files, (files) => ({
      ...files,
      save: () =>
        Effect.fail(
          new Refusal({ code: "invalid", message: "Audience selection can't upload files." }),
        ),
    })),
  );
  yield* refuseProblems(audience.name, problems);
  const references = referencesIn(audience.input, stored);
  const [input = {}] = yield* showFields(audience.input, [stored]);
  return { input, references, source };
});
