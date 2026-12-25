import type { Files } from "@repo/files";
import { Call, inModule, type Database, type Events, type Jobs, Refusal } from "@repo/runtime";
import * as Effect from "effect/Effect";

import { ImportCalls, type ImportInput } from "../contract/importing.ts";
import { findContent } from "../publishing/draft.ts";
import type { Collections } from "../schema/collections.ts";
import { checkImport } from "./check.ts";
import { publishImported, saveImported } from "./save.ts";
import { listImported } from "./standing.ts";

const openImport = Effect.fn("data.openImport")(function* (input: ImportInput<"import.open">) {
  const collection = yield* findContent(input.collection);
  const { definition } = collection;
  if (definition.made === "single")
    return yield* new Refusal({
      code: "invalid",
      message: `${collection.name} is a single, which has only one entry. Staff fill it in in Studio.`,
      collection: collection.name,
    });
  const { languages, timeZone } = (yield* Call).release.definition;
  return {
    fields: definition.fields,
    hasPages: definition.path !== undefined,
    languages,
    timeZone,
    entries: yield* listImported(collection),
  };
});

type Services = Database | Files | Collections | Events | Jobs;

export const importHandlers = ImportCalls.toLayer(
  Effect.map(inModule<Services>(), (handle) => ({
    "import.open": handle(openImport),
    "import.check": handle(checkImport),
    "import.save": handle(saveImported),
    "import.publish": handle(publishImported),
  })),
);
