import type { Reader } from "@repo/definition/texts";
import type { InputOf } from "@repo/module/contract";
import { Call, staffRefusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import type { email } from "../contract/index.ts";
import { checkLetter, fitsEmail, subjectOf } from "../sending/check.ts";
import { siteParts } from "../sending/parts.ts";
import { forStaff } from "../texts/staff/index.ts";
import { composeEmail, type Letter } from "../writing/compose.tsx";
import { type OwnTexts, type Template, writeEmail } from "../writing/write.ts";
import { currentBrand } from "./brand.ts";
import { readOwnTexts } from "./texts.ts";

const render = Effect.fnUntraced(function* (letter: Letter) {
  const sender = yield* currentBrand;
  return yield* Effect.promise(() => composeEmail(letter, sender));
});

export const previewDraft = Effect.fn("email.previewDraft")(function* (
  draft: InputOf<typeof email, "preview_draft">,
) {
  const { language, subject, parts } = draft;
  const { definition } = (yield* Call).release;
  if (!definition.languages.includes(language))
    return yield* staffRefusal("invalid", forStaff.said("draft.language"), {
      fields: ["language"],
    });
  if (!fitsEmail(draft)) return yield* staffRefusal("invalid", forStaff.said("refused.tooLarge"));
  const empty = parts.findIndex((part) => "text" in part && !part.text.trim());
  if (empty !== -1)
    return yield* staffRefusal("invalid", forStaff.said("draft.paragraph"), {
      fields: [`parts.${empty}`],
    });
  const letter = yield* checkLetter(
    { subject, language, parts: yield* siteParts(parts), look: "site" },
    "parts",
  );
  return yield* render(letter);
});

/** An email as somebody could get it now. Without `own`, it has the words that staff have saved. */
export const drawEmail = Effect.fnUntraced(function* <Services>(
  kind: Pick<
    Template<Services>,
    "id" | "labels" | "canChange" | "example" | "to" | "texts" | "message"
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
  const composed = yield* render(letter);
  return { isReal, letter, composed };
});
