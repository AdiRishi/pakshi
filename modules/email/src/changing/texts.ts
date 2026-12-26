import {
  Call,
  Database,
  type EmailPlace,
  emailPlaces,
  type ShownEmail,
} from "@repo/module/runtime";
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

/** "en" of "en-GB". Whoever reads that one gets what is said in English. */
const mainOf = (tag: string) => new Intl.Locale(tag).language;

/** The first braces that hold no value of this email. Its reader would see them as they are. */
export const strayBraces = (text: string, labels: ShownEmail["labels"]) =>
  /\{[^{}]*\}?|\}/u.exec(
    text.replaceAll(/\{(\w+)\}/gu, (whole, name: string) =>
      Object.hasOwn(labels, name) ? "" : whole,
    ),
  )?.[0];

/**
 * What staff say in one email in one language. A place whose words have a value that the email no
 * longer has follows Pakshi again, and is in `outdated`.
 */
export const readOwnTexts = Effect.fnUntraced(function* (
  { id, labels }: Pick<ShownEmail, "id" | "labels">,
  language: string,
) {
  const { sql } = yield* Database;
  const read = SqlSchema.findAll({
    Request: Schema.Void,
    Result: Changed,
    execute: () => sql`SELECT * FROM email_texts WHERE email = ${id}
      AND language IN (${language}, ${mainOf(language)}) ORDER BY language = ${language}`,
  });
  const texts: { [Place in EmailPlace]?: string } = {};
  for (const { place, text } of yield* Effect.orDie(read())) texts[place] = text;
  const outdated = emailPlaces.filter(
    (place) => strayBraces(texts[place] ?? "", labels) !== undefined,
  );
  for (const place of outdated) delete texts[place];
  return { texts: texts satisfies OwnTexts, outdated };
});

/** The languages of the site in which each email has words of the staff. */
export const readChanged = Effect.gen(function* () {
  const { sql } = yield* Database;
  const { languages } = (yield* Call).release.definition;
  const rows = yield* sql<{ email: string; language: string }>`SELECT DISTINCT email, language
    FROM email_texts`.pipe(Effect.orDie);
  const byEmail = Map.groupBy(rows, ({ email }) => email);
  return (email: string) =>
    languages.filter((tag) =>
      byEmail.get(email)?.some(({ language }) => language === tag || language === mainOf(tag)),
    );
});

/** Replaces what staff said in these places. `null` follows Pakshi. */
export const saveOwnTexts = Effect.fnUntraced(function* (
  email: string,
  changes: readonly {
    readonly language: string;
    readonly places: ReadonlyMap<EmailPlace, string | null>;
  }[],
) {
  const { sql, batch } = yield* Database;
  const { languages: ofSite } = (yield* Call).release.definition;
  const statements = changes.flatMap(({ language, places }) => {
    const main = mainOf(language);
    // What was said in "en" before the site was in "en-GB" would come back if it stayed.
    const old = ofSite.includes(main) ? language : main;
    return [...places].flatMap(([place, text]) => [
      sql`DELETE FROM email_texts WHERE email = ${email} AND place = ${place}
        AND language IN (${language}, ${old})`,
      ...(text === null
        ? []
        : [sql`INSERT INTO email_texts ${sql.insert({ email, language, place, text })}`]),
    ]);
  });
  if (statements.length) yield* Effect.orDie(batch(statements));
});
