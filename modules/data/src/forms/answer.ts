import * as HttpServerResponse from "effect/http/HttpServerResponse";

import { speechFor, type Speech } from "../values/reasons.ts";
import { formTexts } from "./texts.ts";

/** The visitor, as far as the answer depends on them. */
export interface Sender {
  /** `<Form>` with JavaScript shows the answer itself. */
  readonly wantsJson: boolean;
  /** The page that the form is on. */
  readonly page: string;
  readonly speech: Speech;
}

/** Reads it from the request, without the body. */
export function senderOf({ url, headers }: Request, languages: readonly string[]): Sender {
  const from = headers.get("Referer");
  const page = from && URL.canParse(from) ? new URL(from) : undefined;
  const isOwn = page?.origin === new URL(url).origin;
  // A page of a site with several languages usually has its own in the address.
  const inPath = languages.find((language) => page?.pathname.split("/").includes(language));
  const accepted = headers.get("Accept-Language")?.split(/[,;]/u) ?? [];
  const spoken = accepted.find((tag) =>
    languages.some((language) => language.split("-")[0] === tag.trim().split("-")[0]),
  );
  return {
    wantsJson: headers.get("Accept")?.includes("application/json") === true,
    page: isOwn ? page.pathname + page.search : "/",
    speech: speechFor(inPath ?? spoken?.trim() ?? languages[0] ?? "en"),
  };
}

const always = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" };

export function sent({ wantsJson, page }: Sender, form: string) {
  if (wantsJson) return HttpServerResponse.jsonUnsafe({ sent: true }, { headers: always });
  const back = new URL(page, "https://site");
  back.searchParams.set("sent", form);
  return HttpServerResponse.empty({
    status: 303,
    headers: { ...always, Location: back.pathname + back.search },
  });
}

const entities = new Map([
  ["&", "&amp;"],
  ["<", "&lt;"],
  [">", "&gt;"],
  ['"', "&quot;"],
]);
const escape = (text: string) => text.replaceAll(/[&<>"]/gu, (sign) => entities.get(sign) ?? "");

interface Mistakes {
  readonly status: number;
  readonly message: string;
  /** By the name of the input. */
  readonly errors?: Readonly<Record<string, string>>;
}

/** Says what is wrong. A browser that goes back still has what was typed. */
export function notSent(
  { wantsJson, page, speech }: Sender,
  { status, message, errors = {} }: Mistakes,
) {
  if (wantsJson)
    return HttpServerResponse.jsonUnsafe({ message, errors }, { status, headers: always });
  const { title, back } = formTexts[speech];
  const list = Object.values(errors).map((text) => `<li>${escape(text)}</li>`);
  return HttpServerResponse.text(
    `<!doctype html>
<html lang="${speech}">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width">
<meta name="robots" content="noindex">
<meta name="color-scheme" content="light dark">
<title>${escape(title)}</title>
<body style="max-width:36rem;margin:3rem auto;padding:0 1.25rem;font:1rem/1.6 system-ui,sans-serif">
<h1 style="font-size:1.5rem">${escape(title)}</h1>
<p>${escape(message)}</p>
${list.length ? `<ul>${list.join("")}</ul>` : ""}
<p><a href="${escape(page)}">${escape(back)}</a></p>
</body>
</html>`,
    {
      status,
      contentType: "text/html; charset=utf-8",
      headers: {
        ...always,
        "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'",
      },
    },
  );
}
