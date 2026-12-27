import { languageName } from "@repo/definition/values";
import type { Json } from "@repo/definition/wire";
import { Files } from "@repo/files";
import {
  Database,
  emailPlaces,
  type ReadThing,
  rowsOf,
  type ShownEmail,
} from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { templatesFor } from "../named.ts";
import { forStaff } from "../texts/staff/index.ts";
import { readFile } from "./logo.ts";

const readId = Schema.decodeUnknownOption(Schema.Struct({ id: Schema.String }));
const idIn = (input: Json) => Option.getOrElse(readId(input), () => ({ id: "" })).id;

const readRows = rowsOf(
  Schema.Struct({
    language: Schema.String,
    place: Schema.Literals(emailPlaces),
    text: Schema.String,
  }),
);

/** The words of the staff in one email, for the activity log. */
export const emailThing =
  <Services>(emails: () => readonly ShownEmail<Services>[]): ReadThing<Database> =>
  (input) =>
    Effect.gen(function* () {
      const id = idIn(input);
      const kind = (yield* templatesFor(emails)).find((one) => one.id === id);
      if (!kind) return null;
      const { sql } = yield* Database;
      const rows = yield* readRows(
        sql`SELECT language, place, text FROM email_texts WHERE email = ${id}`,
      );
      return {
        kind: "email",
        id,
        name: kind.title,
        needs: "settings.edit",
        fields: Object.fromEntries(
          rows.map(({ language, place, text }) => [
            `${language}.${place}`,
            {
              label: forStaff.said(`place.${place}`),
              // In itself, because readers of the log have different languages.
              of: languageName(language, language),
              value: text,
            },
          ]),
        ),
      };
    });

/** The picture above the emails, for the activity log. */
export const logoThing: ReadThing<Database | Files> = Effect.fnUntraced(function* () {
  const { sql } = yield* Database;
  const [row] = yield* readFile(sql`SELECT file FROM email_logo`);
  const file =
    row && (yield* (yield* Files).describe([row.file], { private: false })).get(row.file);
  return {
    kind: "email_logo",
    id: "logo",
    name: forStaff.said("log.logo"),
    needs: "settings.edit",
    fields: { file: { label: forStaff.said("log.file"), value: file?.name ?? null } },
  };
});
