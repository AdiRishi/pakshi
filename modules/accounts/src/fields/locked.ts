import { labelOf } from "@repo/definition";
import { storedOr, type Stored } from "@repo/fields";
import { Call, rightsBehind, staffRefusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { accountFields } from "./kinds.ts";

/**
 * Refuses another value in a field with `changeNeeds` from staff who may not change it, also through a
 * button of the site. `before` is empty for a new account, which starts with the defaults.
 */
export const checkLocked = Effect.fnUntraced(function* (before: Stored, after: Stored) {
  const rights = yield* rightsBehind;
  if (!rights) return;
  const fields = accountFields((yield* Call).release.definition);
  for (const [name, field] of Object.entries(fields)) {
    if (field.changeNeeds === undefined || rights.areas.includes(field.changeNeeds)) continue;
    const [was, is] = [before, after].map((all) => JSON.stringify(storedOr(name, field, all)));
    if (was === is) continue;
    const label = labelOf(name, field);
    return yield* staffRefusal(
      "not_allowed",
      {
        en: `Your role can't change "${label}". An owner of the site can.`,
        fr: `Votre rôle ne permet pas de changer « ${label} ». Un propriétaire du site le peut.`,
      },
      { fields: [name] },
    );
  }
});
