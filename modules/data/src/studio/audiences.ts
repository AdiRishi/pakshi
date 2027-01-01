import { defaultsOf, fieldIn, type Fields } from "@repo/definition";
import { fallbackOf, fieldsWithin, isMoney, keyOf } from "@repo/fields";
import { Call, mayDo, seesAmounts } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import {
  audienceTarget,
  checkAudienceReferences,
  unavailableInput,
} from "../actions/audience-input.ts";
import type { StaffInput } from "../contract/staff.ts";
import {
  type AudienceReader,
  canReadAudienceSource,
  isPublicInput,
  publicField,
} from "../reading/audience.ts";
import { seenIn } from "../reading/scope.ts";
import { Collections, type ShownCollections } from "../schema/collections.ts";
import { forStaffOf } from "../schema/layout.ts";
import { namedBy, pointsInto, type Reference } from "../titles/references.ts";
import { matchingTitles } from "./choices.ts";

// A formatted default can contain record IDs, even inside a block of an optional field.
function defaultReferences(fields: Fields): Reference[] {
  return Object.entries(fields).flatMap(([name, field]) => {
    const nested = fieldsWithin(field).flatMap(defaultReferences);
    if (field.kind !== "richText" || !field.default) return nested;
    const languages = defaultsOf(field);
    for (const language of languages ? Object.keys(languages) : [""]) {
      const stored = { [keyOf(name, field)]: fallbackOf(fieldIn(field, language)) ?? null };
      nested.push(...namedBy({ [name]: field }, stored));
    }
    return nested;
  });
}

export const audiencesFor = Effect.fnUntraced(function* (
  call: Call["Service"],
  collections: ShownCollections,
  name?: string,
) {
  const { staff, release } = call;
  if (!staff || staff.isLooking || !mayDo(staff, "settings.edit")) return [];
  const result: AudienceReader[] = [];
  for (const audience of release.definition.handlers.audiences ?? []) {
    if (name !== undefined && audience.name !== name) continue;
    if (audience.kind === "collection") {
      const source = collections.get(audience.collection);
      if (!source || !canReadAudienceSource(source, audience, staff)) continue;
    } else if (!mayDo(staff, audience.needs)) continue;
    const reader = { staff, audience, references: [] };
    const available = (fields: Fields): boolean =>
      Object.values(fields).every((field) => {
        if (!isPublicInput(field)) return false;
        if (isMoney(field) && !seesAmounts(call)) return false;
        if (field.kind === "account") return mayDo(staff, "people.read");
        if (field.kind === "reference") return !!audienceTarget(collections, reader, field.to);
        return fieldsWithin(field).every(available);
      });
    if (!available(audience.input)) continue;
    const references = defaultReferences(audience.input);
    if (references.length) {
      const allowed = yield* checkAudienceReferences({ ...reader, references }).pipe(
        Effect.as(true),
        Effect.catchTag("Refusal", () => Effect.succeed(false)),
      );
      if (!allowed) continue;
    }
    result.push(reader);
  }
  return result;
});

export const audienceChoices = Effect.fn("studio.audience_choices")(function* ({
  audience,
  to,
  language,
  search,
}: StaffInput<"studio.audience_choices">) {
  const call = yield* Call;
  const collections = yield* Collections.forStaff;
  const [reader] = yield* audiencesFor(call, collections, audience);
  const choice =
    reader && pointsInto(reader.audience.input, to) && audienceTarget(collections, reader, to);
  if (!choice) return yield* unavailableInput();
  const { target, allowed } = choice;
  const version = yield* seenIn(target, { language, fallback: true });
  const source = forStaffOf(version, seesAmounts(call), publicField);
  return yield* matchingTitles({
    // An input grants no access to a title inherited from another collection.
    collections: new Map(),
    source,
    language,
    search,
    titleOnly: true,
    access: allowed,
  });
});
