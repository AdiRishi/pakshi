import { permissionOn, selectedValues } from "@repo/definition";
import { Call, mayDo, staffRefusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";

import type { StaffInput } from "../../contract/staff.ts";
import { findRevision } from "../../publishing/draft.ts";
import { publish } from "../../publishing/publish.ts";
import { saveDraft } from "../../publishing/save-draft.ts";
import { readState, stateAfter } from "../../publishing/state.ts";
import { valuesIn } from "../../publishing/values-in.ts";
import { checkLinks, readableLinks } from "../../reading/references.ts";
import { forStaff } from "../../texts/staff/index.ts";
import { findForContent } from "../find.ts";

/** Puts an entry into something that a reference of it names, such as a category, or takes it out. */
export const putInto = Effect.fnUntraced(function* (input: StaffInput<"content.put_into">) {
  const { collection: name, id, field, target, isIn } = input;
  const { seen } = yield* findForContent(name);
  const reference = seen.fields.get(field);
  if (reference?.field.kind !== "reference" || !reference.field.many)
    return yield* staffRefusal("invalid", forStaff.said("collectionGone"), {
      collection: name,
      fields: ["field"],
    });
  yield* checkLinks({ [field]: reference.field }, { [reference.key]: [target] });
  const { staff, release } = yield* Call;
  const { languages } = release.definition;
  const { draft } = yield* findRevision(input);
  const values = valuesIn(seen, draft, languages[0], languages);
  const stored = values[reference.key];
  const canReference = yield* readableLinks({ [field]: reference.field }, [values]);
  const { to } = reference.field;
  const now = Array.isArray(stored)
    ? stored.filter(Predicate.isString).filter((id) => !canReference || canReference(to, id))
    : [];
  if (now.includes(target) === isIn) return yield* stateAfter(input);

  const before = yield* readState(seen, id);
  const next = isIn ? [...now, target] : now.filter((one) => one !== target);
  const { revision } = yield* saveDraft({
    collection: name,
    id,
    revision: input.revision,
    language: languages[0],
    values: { [field]: selectedValues(reference.field, next) },
  });
  const online = before?.published.map(({ language }) => language) ?? [];
  // Whatever else waits in the draft goes online only when somebody has looked at it.
  if (
    online.length &&
    !before?.scheduled &&
    !before?.changed.length &&
    mayDo(staff, permissionOn(name, "publish"))
  )
    yield* publish({ collection: name, id, languages: online, revision });
  return yield* stateAfter(input);
});
