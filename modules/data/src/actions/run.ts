import { handlerName } from "@repo/definition";
import { Call, Database, Refusal, Site } from "@repo/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { StaffInput } from "../contract/staff.ts";
import { present } from "../reading/present.ts";
import { columnsOf, visible, type SavedRow } from "../reading/rows.ts";
import { chooseLanguage } from "../reading/scope.ts";
import { isContent, ownerOf, type Collection } from "../schema/layout.ts";
import { identifier } from "../schema/text.ts";
import { findForContent, findForRecords } from "../studio/find.ts";
import { refuseProblems } from "../values/problems.ts";
import { actionsOn, fittingColumn, fittingIn, plainName } from "./actions.ts";
import { readFields, showFields } from "./fill-in.ts";

const readAnswer = Schema.decodeUnknownEffect(
  Schema.Union([
    Schema.Struct({ message: Schema.NullOr(Schema.String) }),
    Schema.Struct({ refused: Schema.String }),
  ]),
);

/** Runs one of the site's own buttons on one record, in the site. */
const run = Effect.fnUntraced(function* (
  collection: Collection,
  { id, action: name, language: asked, input }: StaffInput<"records.run_action">,
) {
  const { sql } = yield* Database;
  const { staff, release } = yield* Call;
  const { handlers } = release.definition;
  const refuse = (code: Refusal["code"], message: string) =>
    new Refusal({ code, message, collection: collection.name });
  const action = actionsOn(collection, handlers).find((one) => one.name === name);
  if (!action || !staff) return yield* refuse("not_found", "This button isn't there any more.");

  const language = yield* chooseLanguage(asked);
  const inLanguage = isContent(collection.definition) ? "e.language = ?" : "1";
  const [row] = yield* sql.unsafe<SavedRow>(
    `SELECT ${columnsOf(collection, "e", true)}, ${fittingColumn(collection, handlers, "e")} AS fitting
      FROM ${identifier(collection.table)} e
      WHERE e.id = ? AND ${visible(collection, "e")} AND ${inLanguage}`,
    isContent(collection.definition) ? [id, language] : [id],
  );
  if (!row)
    return yield* refuse(
      "not_found",
      isContent(collection.definition)
        ? "This needs to be published in this language first."
        : "This record isn't there any more.",
    );
  if (!fittingIn(row.fitting).includes(name))
    return yield* refuse("condition", `"${action.label}" doesn't fit this one any more.`);

  const { stored, problems } = yield* readFields(action.input, input);
  yield* refuseProblems(collection.name, problems);
  const [record = null] = yield* present(collection, [row], { withPrivate: true, whole: true });
  const [filledIn = {}] = yield* showFields(action.input, [stored]);
  const { extension, name: ownName } = ownerOf(collection);
  const answer = yield* (yield* Site)
    .run(handlerName("action", `${ownName}.${plainName(name)}`, extension), {
      record,
      input: filledIn,
      staff: { id: staff.id, name: staff.name, email: staff.email },
      language,
    })
    .pipe(Effect.flatMap(readAnswer), Effect.orDie);
  if ("refused" in answer) return yield* refuse("condition", answer.refused);
  return answer;
});

export const runOnContent = Effect.fn("content.run_action")(function* (
  input: StaffInput<"content.run_action">,
) {
  return yield* run(yield* findForContent(input.collection), input);
});
export const runOnRecord = Effect.fn("records.run_action")(function* (
  input: StaffInput<"records.run_action">,
) {
  return yield* run(yield* findForRecords(input.collection), input);
});
