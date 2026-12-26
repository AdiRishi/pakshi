import { type Reader, readerOf } from "@repo/definition/texts";
import * as Effect from "effect/Effect";

import type { TextLanguage } from "../words.ts";
import { Call } from "./call.ts";

/** Somebody who reads this language, with the sentences that the site changed. */
export const readerFor = (tag: string) =>
  Effect.map(Call, ({ release }) => readerOf(tag, release.definition));

/** The member of staff who asks. */
export const staffReader = Effect.flatMap(Call, ({ staff }) => readerFor(staff?.language ?? "en"));

/** The language of Studio that somebody who reads this one understands best. */
export const studioLanguage = (tag: string): TextLanguage =>
  /^(?:fr|mfe)\b/iu.test(tag) ? "fr" : "en";

/** Writes something for staff in each language of Studio. */
export const forEachStudioLanguage = <A>(write: (reader: Reader) => A) =>
  Effect.map(Call, ({ release: { definition } }): Readonly<Record<TextLanguage, A>> => ({
    en: write(readerOf("en", definition)),
    fr: write(readerOf("fr", definition)),
  }));
