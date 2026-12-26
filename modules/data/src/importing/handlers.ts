import type { Accounts, CurrentAccount } from "@repo/accounts";
import type { Files } from "@repo/files";
import {
  Call,
  inModule,
  type Database,
  type Events,
  type Jobs,
  type Modules,
  Refusal,
} from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { ImportCalls, type ImportInput } from "../contract/importing.ts";
import { findCollection, type Collections } from "../schema/collections.ts";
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
    fields: definition.fields,
    hasPages: definition.path !== undefined,
    languages,
    timeZone,
    entries: yield* listImported(collection),
  };
});

type Services =
  | Database
  | Files
  | Accounts
  | CurrentAccount
  | Collections
  | Events
  | Jobs
  | Modules;

export const importHandlers = ImportCalls.toLayer(
  Effect.map(inModule<Services>(), (handle) => ({
    "import.open": handle(openImport),
    "import.check": handle(checkImport),
    "import.save": handle(saveImported),
    "import.publish": handle(publishImported),
  })),
);
