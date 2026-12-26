import { Database, type EmailPlace, emailPlaces } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlSchema from "effect/sql/SqlSchema";

import type { OwnTexts } from "../writing/write.ts";

const Changed = Schema.Struct({
  email: Schema.String,
  language: Schema.String,
  place: Schema.Literals(emailPlaces),
  text: Schema.String,
});

/** What staff say in one email in one language. */
export const readOwnTexts = Effect.fnUntraced(function* (email: string, language: string) {
  const { sql } = yield* Database;
  const read = SqlSchema.findAll({
    Request: Schema.Void,
    Result: Changed,
    execute: () => sql`SELECT * FROM email_texts WHERE email = ${email} AND language = ${language}`,
  });
  const rows = yield* Effect.orDie(read());
  const texts: { [Place in EmailPlace]?: string } = {};
  for (const { place, text } of rows) texts[place] = text;
  return texts satisfies OwnTexts;
});

/** In which languages each email has words of the staff. */
export const readChanged = Effect.gen(function* () {
  const { sql } = yield* Database;
  const rows = yield* sql<{ email: string; language: string }>`SELECT DISTINCT email, language
    FROM email_texts ORDER BY language`.pipe(Effect.orDie);
  return Map.groupBy(rows, ({ email }) => email);
});

/** Statements that replace what staff said there before. */
export const saveOwnTexts = Effect.fnUntraced(function* (
  email: string,
  language: string,
  texts: OwnTexts,
) {
  const { sql, batch } = yield* Database;
  yield* batch([
    sql`DELETE FROM email_texts WHERE email = ${email} AND language = ${language}`,
    ...emailPlaces.flatMap((place) => {
      const text = texts[place];
      return text === undefined
        ? []
        : [sql`INSERT INTO email_texts ${sql.insert({ email, language, place, text })}`];
    }),
  ]).pipe(Effect.orDie);
});
