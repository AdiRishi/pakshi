import { handlerName, ownerOf } from "@repo/definition/wire";
import { plainWords } from "@repo/fields";
import { needsOf } from "@repo/module/contract";
import {
  Call,
  checkRights,
  Database,
  Refusal,
  Site,
  staffRefusal,
  type Words,
} from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { StaffInput } from "../contract/staff.ts";
import { markAsHandled } from "../forms/handled.ts";
import { present } from "../reading/present.ts";
import { columnsOf, visible, type SavedRow } from "../reading/rows.ts";
import { chooseLanguage } from "../reading/scope.ts";
import { isContent, type Collection } from "../schema/layout.ts";
import { identifier } from "../schema/text.ts";
import { findForContent, findForRecords } from "../studio/find.ts";
import { actionsOn, fittingColumn, fittingIn, plainName } from "./actions.ts";
import { fillIn } from "./fill-in.ts";

const readAnswer = Schema.decodeUnknownEffect(
  Schema.Union([
    Schema.Struct({ message: Schema.NullOr(Schema.String) }),
    Schema.Struct({ refused: Refusal }),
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
  const refuse = (code: Refusal["code"], words: Words) =>
    staffRefusal(code, words, { collection: collection.name });
  const action = actionsOn(collection, handlers).find((one) => one.name === name);
  if (!action || !staff)
    return yield* refuse("not_found", {
      en: "This button isn't there any more.",
      fr: "Ce bouton n'existe plus.",
    });

  if (action.needs) yield* checkRights(staff, needsOf(action.needs));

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
        ? {
            en: "This needs to be published in this language first.",
            fr: "Il faut d'abord le publier dans cette langue.",
          }
        : { en: "This isn't there any more.", fr: "Ce n'est plus là." },
    );
  if (!fittingIn(row.fitting).includes(name))
    return yield* refuse("condition", {
      en: `"${action.label}" doesn't fit this one any more.`,
      fr: `« ${action.label} » ne convient plus ici.`,
    });

  const filledIn = yield* fillIn(collection.name, action.input, input);
  const [record = null] = yield* present(collection, [row], { withPrivate: true, whole: true });
  const { extension, name: ownName } = ownerOf(collection.name);
  const answer = yield* (yield* Site)
    .run(handlerName("action", `${ownName}.${plainName(name)}`, extension), {
      record,
      input: filledIn,
      staff: { id: staff.id, name: staff.name, email: staff.email },
      language,
    })
    .pipe(Effect.flatMap(readAnswer), Effect.orDie);
  if ("refused" in answer) return yield* refuse("condition", plainWords(answer.refused));
  if (action.dealsWithIt) yield* markAsHandled(collection, id);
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
