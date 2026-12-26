import { Call, defineModule, Refusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { importing, type ImportInput } from "../contract/importing.ts";
import { findCollection } from "../schema/collections.ts";
import { isModerated } from "../writing/moderation.ts";
import { checkImport } from "./check.ts";
import { publishImported, saveImported } from "./save.ts";
import { listImported } from "./standing.ts";

const openImport = Effect.fn("data.openImport")(function* (input: ImportInput<"import.open">) {
  const collection = yield* findCollection(input.collection);
  const { name, definition } = collection;
  const { made } = definition;
  const refuse = (message: string) => new Refusal({ code: "invalid", message, collection: name });
  if (made === "form") return yield* refuse(`${name} is a form, and only visitors send those.`);
  if (definition.owned)
    return yield* refuse(
      `The records of ${name} belong to accounts, and an import can't know whose they are.`,
    );
  const { languages, timeZone } = (yield* Call).release.definition;
  return {
    made,
    unique: definition.unique ?? [],
    moderated: isModerated(collection),
    fields: definition.fields,
    hasPages: definition.path !== undefined,
    languages,
    timeZone,
    entries: yield* listImported(collection),
  };
});

/** For the door of `pakshi import`. They aren't among those of the module, so the site can't ask for them. */
export const importModule = defineModule(importing, {
  migrations: [],
  handlers: {
    open: openImport,
    check: checkImport,
    save: saveImported,
    publish: publishImported,
  },
});
