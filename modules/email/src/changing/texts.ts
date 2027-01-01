import { strayBraces } from "@repo/definition/check";
import {
  Database,
  type EmailPlace,
  emailPlaces,
  rowsOf,
  type ShownEmail,
} from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import type { OwnTexts } from "../writing/write.ts";

const Place = Schema.Struct({ language: Schema.String, place: Schema.Literals(emailPlaces) });
export const readTexts = rowsOf(Schema.Struct({ ...Place.fields, text: Schema.String }));
const readLanguages = rowsOf(
  Schema.Struct({ ...Place.fields, email: Schema.String, changed: Schema.BooleanFromBit }),
);

const mainOf = (tag: string) => new Intl.Locale(tag).language;

/** A regional choice takes precedence over the shared language, even for a reset. */
export function effectivePlaces<Row extends typeof Place.Type>(
  rows: readonly Row[],
  language: string,
) {
  const main = mainOf(language);
  const selected = new Map<EmailPlace, Row>();
  for (const row of rows)
    if (row.language === language || (row.language === main && !selected.has(row.place)))
      selected.set(row.place, row);
  return [...selected.values()];
}

/**
 * What staff say in one email in one language. A place whose words have a value that the email no
 * longer has follows Pakshi again, and is in `outdated`.
 */
export const readOwnTexts = Effect.fnUntraced(function* (
  { id, labels, canChange }: Pick<ShownEmail, "id" | "labels" | "canChange">,
  language: string,
) {
  const { sql } = yield* Database;
  const rows = yield* Effect.orDie(
    readTexts(sql`SELECT language, place, text FROM email_texts WHERE email = ${id}
      AND language IN (${language}, ${mainOf(language)})`),
  );
  const texts: { [Place in EmailPlace]?: string } = {};
  for (const { place, text } of effectivePlaces(rows, language))
    if (text && canChange.includes(place)) texts[place] = text;
  const outdated = emailPlaces.filter(
    (place) => strayBraces(texts[place] ?? "", labels) !== undefined,
  );
  for (const place of outdated) delete texts[place];
  return { texts: texts satisfies OwnTexts, outdated };
});

/** The languages of the site in which each email has words of the staff. */
export const readChanged = Effect.gen(function* () {
  const { sql } = yield* Database;
  const rows = yield* Effect.orDie(
    readLanguages(sql`SELECT email, language, place, text <> '' AS changed FROM email_texts`),
  );
  const byEmail = Map.groupBy(rows, ({ email }) => email);
  return (email: string, languages: readonly string[]) => {
    const saved = byEmail.get(email);
    if (!saved) return [];
    return languages.filter((tag) => effectivePlaces(saved, tag).some(({ changed }) => changed));
  };
});

/** Replaces what staff said in these places. `null` follows Pakshi. */
export const saveOwnTexts = Effect.fnUntraced(function* (
  email: string,
  changes: readonly {
    readonly language: string;
    readonly places: ReadonlyMap<EmailPlace, string | null>;
  }[],
) {
  const { sql } = yield* Database;
  for (const { language, places } of changes) {
    const regional = language !== mainOf(language);
    for (const [place, text] of places) {
      if (text === null && !regional) {
        yield* sql`DELETE FROM email_texts WHERE email = ${email}
          AND language = ${language} AND place = ${place}`;
      } else {
        const row = { email, language, place, text: text ?? "" };
        yield* sql`INSERT INTO email_texts ${sql.insert(row)}
          ON CONFLICT (email, language, place) DO UPDATE SET text = excluded.text`;
      }
    }
  }
}, Effect.orDie);
