import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { Printer } from "./printer.ts";

const objects = [
  "<</Type/Catalog/Pages 2 0 R>>",
  "<</Type/Pages/Kids[3 0 R]/Count 1>>",
  "<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Contents 4 0 R/Resources<</Font<</F 5 0 R>>>>>>",
];
const says = "BT /F 14 Tf 60 760 Td (Cloudflare prints the page of this document here.) Tj ET";
const all = [
  ...objects,
  `<</Length ${says.length}>>stream\n${says}\nendstream`,
  "<</Type/Font/Subtype/Type1/BaseFont/Helvetica>>",
];
const file = `%PDF-1.4\n${all.map((one, index) => `${index + 1} 0 obj${one}endobj\n`).join("")}trailer<</Root 1 0 R/Size ${all.length + 1}>>\n%%EOF\n`;

/**
 * For a developer's computer and for tests, which have no browser of Cloudflare: a PDF with one
 * sentence. The page of the document is the real one.
 */
export const pretendPrinter = Layer.succeed(Printer, {
  print: () => Effect.sync(() => new TextEncoder().encode(file)),
});
