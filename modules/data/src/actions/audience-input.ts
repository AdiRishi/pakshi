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
import { Collections } from "../schema/collections.ts";
import { people, referencesIn } from "../titles/references.ts";
import { readFields, showFields } from "./fill-in.ts";

const unavailable = () =>
  new Refusal({ code: "not_allowed", message: "This audience input isn't available." });

export const checkAudienceReferences = Effect.fnUntraced(function* (reader: AudienceReader) {
  const { staff, audience, references } = reader;
  if (!references.length) return;
  const { sql } = yield* Database;
  const collections = yield* Collections.forStaff;
  const source = audience.kind === "collection" ? collections.get(audience.collection) : undefined;
  const access = audienceAccess(reader);
  for (const [name, group] of Map.groupBy(references, ({ to }) => to)) {
    const ids = group.map(({ id }) => id);
    if (name === people) {
      if (!mayDo(staff, "people.read")) return yield* unavailable();
      const known = yield* (yield* Accounts)
        .titles(ids)
        .pipe(Effect.updateService(Call, (call) => ({ ...call, ...asStaff(staff) })));
      if (ids.some((id) => !known.has(id))) return yield* unavailable();
      continue;
    }
    const target = collections.get(name);
    if (!target || ownerOf(name).extension !== ownerOf(audience.name).extension)
      return yield* unavailable();
    // A source assignment can name its directory target without opening the whole directory.
    const directory = source?.staffScope?.directory === name;
    if (!directory && !target.staffScope && !mayDo(staff, permissionOn(name, "read")))
      return yield* unavailable();
    const allowed = directory
      ? staffSelection(source, { directoryId: "e.id" }, staff, audienceNeeds(source, audience))
      : access(target, "e");
    const missing = yield* sql`SELECT 1 FROM json_each(${JSON.stringify(ids)}) asked
      WHERE NOT EXISTS (SELECT 1 FROM ${sql(target.approved?.table ?? target.table)} e
        WHERE e.id = asked.value AND ${sql.unsafe(allowed.text, allowed.values)}) LIMIT 1`;
    if (missing.length) return yield* unavailable();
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
