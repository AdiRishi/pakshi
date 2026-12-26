import { Files } from "@repo/files";
import { Database, rowsOf, Site, staffRefusal } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

import { forStaff } from "../texts/staff/index.ts";

/** What every mail program shows. Outlook and Gmail leave out an SVG, and Outlook a WebP. */
const shownEverywhere = new Set(["image/png", "image/jpeg", "image/gif"]);
const megabyte = 1_000_000;

/** The file above the emails, if there is one. */
export const readFile = rowsOf(Schema.Struct({ file: Schema.String }));

/** The picture above each email to visitors, with a whole address, or `null`. */
export const readLogo = Effect.gen(function* () {
  const { sql } = yield* Database;
  const files = yield* Files;
  const { address } = yield* Site;
  const [row] = yield* readFile(sql`SELECT file FROM email_logo`);
  const logo = row && (yield* files.describe([row.file], { private: false })).get(row.file);
  if (!logo) return null;
  const { id, url, width, height } = logo;
  return { id, url: new URL(url, address).href, width, height };
}).pipe(Effect.orDie);

/** `null` takes it away, and the emails have the name of the site again. */
export const setLogo = Effect.fn("email.setLogo")(function* ({
  file,
}: {
  readonly file: string | null;
}) {
  const { sql, batch } = yield* Database;
  const files = yield* Files;
  if (file !== null) {
    const picture = (yield* Effect.orDie(files.describe([file], { private: false }))).get(file);
    // Only a picture that Pakshi has read has a size. The type of any other file is what somebody says.
    if (!picture?.width || !shownEverywhere.has(picture.type) || picture.bytes > megabyte)
      return yield* staffRefusal("invalid", forStaff.said("logo.wrong"), { fields: ["file"] });
  }
  yield* batch([
    sql`DELETE FROM email_logo`,
    ...(file === null ? [] : [sql`INSERT INTO email_logo (one, file) VALUES (1, ${file})`]),
    // Emails that were sent point at every logo that there was, so none is ever let go.
    ...(file === null ? [] : files.use({ collection: "pakshi/email", id: file }, [file])),
  ]).pipe(Effect.orDie);
});
