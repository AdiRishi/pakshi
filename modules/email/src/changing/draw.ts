import { EmailPartSchema } from "@repo/definition/schema";
import type { Reader } from "@repo/definition/texts";
import type { SiteEmailPart } from "@repo/definition/wire";
import type { InputOf } from "@repo/module/contract";
import { Site, staffRefusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { email } from "../contract/index.ts";
import { checkLetter, subjectOf } from "../sending/check.ts";
import { siteParts } from "../sending/parts.ts";
import { forStaff } from "../texts/staff/index.ts";
import { composeEmail, type Letter } from "../writing/compose.tsx";
import { type OwnTexts, type Template, writeEmail } from "../writing/write.ts";
import { Brand, currentBrand } from "./brand.ts";
import { checkDraft, savedDocument } from "./drafts.ts";
import { draftPictures, type ReadMedia, unavailable } from "./pictures.ts";
import { readOwnTexts } from "./texts.ts";

const render = Effect.fnUntraced(function* (letter: Letter) {
  const sender = yield* currentBrand;
  return yield* Effect.promise(() => composeEmail(letter, sender));
});

const draftLetter = Effect.fnUntraced(function* <Services>(
  readMedia: ReadMedia<Services>,
  draft: InputOf<typeof email, "preview_draft">,
) {
  const { language, subject } = draft;
  yield* checkDraft(draft);
  const { paths } = yield* draftPictures(readMedia, draft);
  const { address } = yield* Site;
  const parts: SiteEmailPart[] = [];
  for (const [index, part] of draft.parts.entries()) {
    if ("text" in part && !part.text.trim())
      return yield* staffRefusal("invalid", forStaff.said("draft.paragraph"), {
        fields: [`parts.${index}`],
      });
    if ("picture" in part) {
      const { picture } = part;
      if (!picture?.file) return yield* unavailable(index);
      const path = paths.get(picture.file);
      if (!path) return yield* unavailable(index);
      if (!picture.alt.trim())
        return yield* staffRefusal("invalid", forStaff.said("draft.alt"), {
          fields: [`parts.${index}`],
        });
      parts.push({ picture: { alt: picture.alt, url: new URL(path, address).href } });
    } else parts.push(part);
  }
  const letter = yield* checkLetter(
    { subject, language, parts: yield* siteParts(parts), look: "site" },
    "parts",
  );
  return { letter, pictures: [...paths.keys()] };
});

export const savedLetter = Effect.fnUntraced(function* <Services>(
  readMedia: ReadMedia<Services>,
  revision: InputOf<typeof email, "test_draft">,
) {
  const draft = yield* savedDocument(revision);
  const { letter, pictures } = yield* draftLetter(readMedia, draft);
  return { subject: letter.subject, parts: letter.parts, language: draft.language, pictures };
});

export const PreparedDraft = Schema.Struct({
  subject: Schema.String,
  parts: Schema.Array(EmailPartSchema),
  language: Schema.String,
  pictures: Schema.Array(Schema.String),
  brand: Brand,
});

/** Capture the reviewed revision in the approval transaction. Keep its pictures until all batches queue. */
export const prepareDraft = Effect.fnUntraced(function* <Services>(
  readMedia: ReadMedia<Services>,
  revision: InputOf<typeof email, "test_draft">,
) {
  return {
    ...(yield* savedLetter(readMedia, revision)),
    brand: yield* currentBrand,
  } satisfies typeof PreparedDraft.Type;
});

export const previewDraft = <Services>(readMedia: ReadMedia<Services>) =>
  Effect.fn("email.previewDraft")(function* (draft: InputOf<typeof email, "preview_draft">) {
    const { letter } = yield* draftLetter(readMedia, draft);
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
