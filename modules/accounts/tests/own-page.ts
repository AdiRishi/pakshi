import type { Json } from "@repo/definition/wire";
import * as Schema from "effect/Schema";

import type { Browser } from "./browser.ts";
import type { openSite } from "./site.ts";

const origin = "https://school.example";

const Answer = Schema.Union([
  Schema.Struct({
    ok: Schema.StructWithRest(
      Schema.Struct({
        cookies: Schema.Array(Schema.String),
        to: Schema.optionalKey(Schema.String),
        returnTo: Schema.optionalKey(Schema.String),
      }),
      [Schema.Record(Schema.String, Schema.Json)],
    ),
  }),
  Schema.Struct({
    refused: Schema.Struct({
      code: Schema.String,
      fields: Schema.optionalKey(Schema.Array(Schema.String)),
      to: Schema.optionalKey(Schema.Undefined),
      returnTo: Schema.optionalKey(Schema.Undefined),
    }),
  }),
]);

/** The site's own sign-in page in a browser: it asks as the package of the site does. */
export function ownPageIn(
  site: Pick<Awaited<ReturnType<typeof openSite>>, "ask">,
  browser: Browser,
  address: string | null = "203.0.113.7",
) {
  const cookie = (name: string) => browser.cookies.get(`__Host-pakshi-${name}`) ?? null;
  const ask = async (name: string, input: { readonly [name: string]: Json }) => {
    const answer = await site.ask(
      `accounts.${name}`,
      { browser: { origin, reads: browser.language }, ...input },
      {
        visitor: { session: cookie("session"), guest: cookie("guest"), preview: null, address },
      },
    );
    const read = Schema.decodeUnknownSync(Answer)(answer);
    if ("refused" in read) return read.refused;
    const { cookies, ...rest } = read.ok;
    browser.keep(cookies);
    return rest;
  };
  return {
    open: (returnTo: string | null = null) =>
      ask("open_sign_in", {
        signingIn: cookie("signing-in"),
        waiting: cookie("waiting"),
        returnTo,
      }),
    send: (email: string | null) => ask("send_code", { signingIn: cookie("signing-in"), email }),
    check: (code: string, returnTo: string | null = null) =>
      ask("check_code", { signingIn: cookie("signing-in"), code, returnTo }),
    google: (returnTo: string | null = null) => ask("go_to_google", { returnTo }),
  };
}
