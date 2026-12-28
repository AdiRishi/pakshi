import type { Reader } from "@repo/definition/texts";
import * as Effect from "effect/Effect";

import { subjectOf } from "../sending/check.ts";
import { composeEmail } from "../writing/compose.tsx";
import { type OwnTexts, type Template, writeEmail } from "../writing/write.ts";
import { currentBrand } from "./brand.ts";
import { readOwnTexts } from "./texts.ts";

/** An email as somebody could get it now. Without `own`, it has the words that staff have saved. */
export const drawEmail = Effect.fnUntraced(function* <Services>(
  kind: Pick<
    Template<Services>,
    "id" | "labels" | "canChange" | "example" | "to" | "texts" | "defaults"
  >,
  reader: Reader,
  own?: OwnTexts,
  example?: string,
) {
  const { content, isReal } = yield* kind.example(reader, example);
  const texts = own ?? (yield* readOwnTexts(kind, reader.tag)).texts;
  const look = kind.to === "staff" ? ("pakshi" as const) : ("site" as const);
  const written = writeEmail(kind, content, reader, texts);
  const letter = { ...written, subject: subjectOf(written.subject), look };
  const sender = yield* currentBrand;
  const composed = yield* Effect.promise(() => composeEmail(letter, sender));
  return { isReal, letter, composed };
});
