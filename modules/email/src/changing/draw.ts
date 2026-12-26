import type { Reader } from "@repo/definition/texts";
import { Call, type ShownEmail, Site } from "@repo/module/runtime";
import * as Effect from "effect/Effect";

import { composeEmail } from "../writing/compose.ts";
import { type OwnTexts, writeEmail } from "../writing/write.ts";
import { readLogo } from "./logo.ts";
import { readOwnTexts } from "./texts.ts";

/** An email as somebody could get it now. Without `own`, it has the words that staff have saved. */
export const drawEmail = Effect.fnUntraced(function* <Services>(
  kind: ShownEmail<Services>,
  reader: Reader,
  own?: OwnTexts,
) {
  const { texts, outdated } = own
    ? { texts: own, outdated: [] }
    : yield* readOwnTexts(kind, reader.tag);
  const content = yield* kind.example(reader);
  const look = kind.to === "staff" ? ("pakshi" as const) : ("site" as const);
  const letter = { ...writeEmail(kind, content, reader, texts), look };
  const { definition: site } = (yield* Call).release;
  const { address } = yield* Site;
  const composed = composeEmail(letter, { site, address, logo: yield* readLogo });
  return { texts, outdated, content, letter, composed };
});
