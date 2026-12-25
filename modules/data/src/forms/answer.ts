import { chooseLanguage, goOn, html, show, type Visit } from "@repo/pages";
import * as Effect from "effect/Effect";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

import { formTexts } from "./texts.ts";

/** The visitor who sends a form, as far as the answer depends on them. */
export interface Sender {
  readonly visit: Visit;
  /** `<Form>` with JavaScript shows the answer itself. */
  readonly wantsJson: boolean;
  /** The page that the form is on. */
  readonly page: string;
}

/** Reads it from the request, without the body. */
export function senderOf({ url: address, headers }: Request, languages: readonly string[]): Sender {
  const url = new URL(address);
  const from = headers.get("Referer");
  const page = from ? URL.parse(from) : null;
  const isOwn = page?.origin === url.origin;
  // A page of a site with several languages usually has its own in the address.
  const inPath = languages.find((language) => page?.pathname.split("/").includes(language));
  const wanted = inPath ?? headers.get("Accept-Language") ?? "";
  return {
    visit: { url, headers, language: chooseLanguage(wanted, languages), framed: false },
    wantsJson: headers.get("Accept")?.includes("application/json") === true,
    page: isOwn ? page.pathname + page.search : "/",
  };
}

const always = { "Cache-Control": "no-store" };

export function sent({ visit, wantsJson, page }: Sender, form: string) {
  if (wantsJson)
    return Effect.succeed(HttpServerResponse.jsonUnsafe({ sent: true }, { headers: always }));
  const back = new URL(page, visit.url);
  back.searchParams.set("sent", form);
  return goOn(visit, back.pathname + back.search);
}

interface Mistakes {
  readonly status: number;
  readonly message: string;
  /** By the name of the input. */
  readonly errors?: Readonly<Record<string, string>>;
}

/** Says what is wrong. A browser that goes back still has what was typed. */
export function notSent(
  { visit, wantsJson, page }: Sender,
  { status, message, errors = {} }: Mistakes,
) {
  if (wantsJson)
    return Effect.succeed(
      HttpServerResponse.jsonUnsafe({ message, errors }, { status, headers: always }),
    );
  const { title, back } = formTexts[visit.language.texts];
  const list = Object.values(errors).map((text) => html`<li>${text}</li>`);
  return show(visit, {
    title,
    status,
    body: html`<h1>${title}</h1>
      <p class="lead">${message}</p>
      ${
        list.length > 0 &&
        html`<ul>
          ${list}
        </ul>`
      }
      <p><a href="${page}">${back}</a></p>`,
  });
}
