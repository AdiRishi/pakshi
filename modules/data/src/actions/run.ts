import type { Said } from "@repo/definition/texts";
import { handlerName, ownerOf } from "@repo/definition/wire";
import { saidTo, textOf } from "@repo/fields";
import { permissionsOf } from "@repo/module/contract";
import {
  Call,
  checkRights,
  Database,
  Refusal,
  seesAmounts,
  Site,
  staffRefusal,
  writeLineNow,
} from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { StaffInput } from "../contract/staff.ts";
import { present } from "../reading/present.ts";
import { columnsOf, readSaved, storedIn, visible } from "../reading/rows.ts";
import { chooseLanguage } from "../reading/scope.ts";
import { forStaffOf } from "../schema/collections.ts";
import { type Collection, isContent } from "../schema/layout.ts";
import { identifier } from "../schema/text.ts";
import { findForContent, findForRecords } from "../studio/find.ts";
import { forStaff } from "../texts/staff/index.ts";
import { actionAccess, actionsOn, fittingColumn, fittingIn } from "./actions.ts";
import { fillIn } from "./fill-in.ts";
import { checkAction } from "./resume.ts";
import { staffForSite } from "./staff.ts";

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
  /** The version of it that they had before them. */
  seen: string | undefined,
) {
  const { sql } = yield* Database;
  const { staff, release } = yield* Call;
  const { handlers } = release.definition;
  const refuse = (code: Refusal["code"], says: Said) =>
    staffRefusal(code, says, { collection: collection.name });
  const action = actionsOn(collection, handlers).find((one) => one.name === name);
  if (!action || !staff) return yield* refuse("not_found", forStaff.said("button.gone"));

  if (!collection.staffScope) yield* checkRights(staff, action.needs);
  const access = actionAccess(collection, action, staff);

  const language = yield* chooseLanguage(asked);
  const inLanguage = isContent(collection.definition) ? "e.language = ?" : "1";
  const [row] = yield* readSaved(
    sql.unsafe(
      `SELECT ${columnsOf(collection, "e", true)}, ${fittingColumn(collection, [action], "e")} AS fitting,
        ${isContent(collection.definition) ? "(SELECT revision FROM pakshi_entries WHERE collection = ? AND id = e.id)" : "e.version"} AS seen
      FROM ${identifier(collection.table)} e
      WHERE e.id = ? AND ${visible(collection, "e")} AND ${inLanguage} AND ${access.text}`,
      isContent(collection.definition) ? [collection.name, id, language] : [id, ...access.values],
    ),
  );
  if (!row)
    return yield* refuse(
      "not_found",
      isContent(collection.definition)
        ? forStaff.said("button.publishFirst")
        : forStaff.said("gone"),
    );
  if ((collection.staffScope || seen !== undefined) && row.seen !== seen)
    return yield* refuse("condition", forStaff.said("record.changed"));
  if (!fittingIn(row.fitting).includes(name))
    return yield* refuse("condition", forStaff.said("button.doesNotFit", { button: action.label }));

  const filledIn = yield* fillIn(collection.name, action.input, input);
  const { staffScope } = collection;
  const target = {
    collection: collection.name,
    id,
    action: name,
    ...(staffScope
      ? {
          scope: {
            directory: staffScope.directory,
            key: staffScope.key,
            target: textOf(storedIn(collection, row)[staffScope.key]),
            version: textOf(row.seen),
          },
        }
      : { needs: permissionsOf(action.needs) }),
  };
  const shown = staffScope ? forStaffOf(collection, seesAmounts({ staff, release })) : collection;
  const [record = null] = yield* present(shown, [row], { withPrivate: true, whole: true });
  const { extension, name: ownName } = ownerOf(collection.name);
  if (staffScope) yield* checkAction(target, staff);
  yield* writeLineNow;
  const answer = yield* (yield* Site)
    .run(
      handlerName("action", `${ownName}.${ownerOf(name).name}`, extension),
      {
        record,
        input: filledIn,
        staff: staffForSite(staff),
        language,
      },
      {
        label: action.label,
        needs: action.needs,
        record: target,
      },
    )
    .pipe(Effect.flatMap(readAnswer), Effect.orDie);
  if ("refused" in answer) return yield* refuse("condition", saidTo(answer.refused));
  return answer;
});

export const runOnContent = Effect.fn("content.run_action")(function* (
  input: StaffInput<"content.run_action">,
) {
  return yield* run((yield* findForContent(input.collection)).whole, input, input.revision);
});
export const runOnRecord = Effect.fn("records.run_action")(function* (
  input: StaffInput<"records.run_action">,
) {
  return yield* run((yield* findForRecords(input.collection)).whole, input, input.version);
});
