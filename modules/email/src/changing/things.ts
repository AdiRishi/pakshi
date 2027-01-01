import { languageName } from "@repo/definition/values";
import type { Json } from "@repo/definition/wire";
import { Files } from "@repo/files";
import { Database, type ReadThing, type ShownEmail } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { templatesFor } from "../named.ts";
import { forStaff } from "../texts/staff/index.ts";
import { readFile } from "./logo.ts";
import { effectivePlaces, readTexts } from "./texts.ts";

const readId = Schema.decodeUnknownOption(Schema.Struct({ id: Schema.String }));
const idIn = (input: Json) => Option.getOrElse(readId(input), () => ({ id: "" })).id;

/** The words of the staff in one email, for the activity log. */
export const emailThing =
  <Services>(emails: () => readonly ShownEmail<Services>[]): ReadThing<Database> =>
  (input) =>
    Effect.gen(function* () {
      const id = idIn(input);
      const kind = (yield* templatesFor(emails)).find((one) => one.id === id);
      if (!kind) return null;
      const { sql } = yield* Database;
      const rows = yield* readTexts(
        sql`SELECT language, place, text FROM email_texts WHERE email = ${id}`,
      );
      return {
        kind: "email",
        id,
        name: kind.title,
        needs: "settings.edit",
        fields: Object.fromEntries(
          kind.languages.flatMap((language) =>
            effectivePlaces(rows, language).map(({ place, text }) => [
              `${language}.${place}`,
              {
                label: forStaff.said(`place.${place}`),
                // In itself, because readers of the log have different languages.
                of: languageName(language, language),
                value: text || null,
              },
            ]),
          ),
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

export const draftActivity = (id: string) => ({
  kind: "email_draft",
  id,
  name: forStaff.said("log.draft"),
  needs: "settings.edit" as const,
  fields: {},
});

export const draftThing: ReadThing<never> = (input, done) => {
  const id = idIn(done === undefined ? (input.expected ?? input) : done);
  return Effect.succeed(id ? draftActivity(id) : null);
};
