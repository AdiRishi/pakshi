import { Accounts } from "@repo/accounts";
import { productsCollection, shopCurrency } from "@repo/definition";
import { Call, defineModule, Refusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Redacted from "effect/Redacted";

import { importing, type ImportInput } from "../contract/importing.ts";
import { findCollection } from "../schema/collections.ts";
import { people } from "../titles/references.ts";
import { isModerated } from "../writing/moderation.ts";
import { checkImport } from "./check.ts";
import { openPeople, ownerIn } from "./people.ts";
import { productsBySlug } from "./products.ts";
import { publishImported, saveImported } from "./save.ts";
import { importKey, listImported } from "./standing.ts";

const openImport = Effect.fn("data.openImport")(function* (input: ImportInput<"import.open">) {
  if (input.collection === people) return yield* openPeople;
  const collection = yield* findCollection(input.collection);
  const { name, definition } = collection;
  const { made } = definition;
  const refuse = (message: string) => new Refusal({ code: "invalid", message, collection: name });
  if (made === "form") return yield* refuse(`${name} is a form, and only visitors send those.`);
  const { languages, timeZone, payments } = (yield* Call).release.definition;
  const currency = name === productsCollection && shopCurrency(payments);
  const products = yield* productsBySlug;
  return {
    made,
    key: Redacted.value(yield* importKey),
    unique: definition.unique ?? [],
    owner: ownerIn(collection),
    moderated: isModerated(collection),
    fields: definition.fields,
    ...(currency && { currency }),
    ...(products && { products }),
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
    uninvited: () => Effect.flatMap(Accounts, ({ countUninvited }) => countUninvited),
  },
});
