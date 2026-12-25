import { labelOf } from "@repo/definition";
import { storedOr, type Stored } from "@repo/fields";
import { Call, fieldIsLocked, rightsBehind } from "@repo/module/runtime";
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
    if (field.changeNeeds === undefined || rights.permissions.includes(field.changeNeeds)) continue;
    const [was, is] = [before, after].map((all) => JSON.stringify(storedOr(name, field, all)));
    if (was === is) continue;
    return yield* fieldIsLocked(name, labelOf(name, field));
  }
});
