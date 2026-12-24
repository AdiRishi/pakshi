import { readFile } from "node:fs/promises";

import * as Schema from "effect/Schema";
import type { Miniflare } from "miniflare";

const list = Schema.Array(Schema.JsonObject);
const Store = Schema.Struct({
  categories: list,
  products: list,
  variants: list,
  prices: list,
  inventory: list,
  taxes: list,
  delivery: list,
  discounts: list,
  giftCards: list,
});
/** The staff operation that saves each part. A product needs its categories, and so on. */
const operations = [
  ["categories", "saveCategory"],
  ["products", "saveProduct"],
  ["variants", "saveVariant"],
  ["prices", "savePrice"],
  ["inventory", "adjustStock"],
  ["taxes", "saveTax"],
  ["delivery", "saveShipping"],
  ["discounts", "saveDiscount"],
  ["giftCards", "issueGiftCard"],
] as const;

const readStore = Schema.decodeUnknownSync(Schema.fromJsonString(Store), {
  onExcessProperty: "error",
});

/** Fills the shop of a local Runtime from a file, through the staff API. */
export async function seedStore(runtime: Miniflare, authorization: string, file: string) {
  const store = readStore(await readFile(file, "utf8"));
  const worker = await runtime.getWorker();
  for (const [part, operation] of operations)
    for (const [index, input] of store[part].entries()) {
      const response = await worker.fetch("http://127.0.0.1/api/commerce/" + operation, {
        method: "POST",
        headers: { authorization },
        body: JSON.stringify(input),
      });
      const answer = await response.text();
      if (!response.ok || JSON.parse(answer).status !== "saved")
        throw new Error(`Cannot load ${file}. ${part}[${index}] was refused: ${answer}`);
    }
}
