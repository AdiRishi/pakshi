import type { SiteDefinition } from "@repo/definition";
import { languageInAddress, languageOfPage, localeOfPage } from "@repo/definition/texts";
import { formAnchor } from "@repo/definition/wire";
import { goOn, html, show, type Visit } from "@repo/pages";
import * as Effect from "effect/Effect";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

import { forVisitors } from "../texts/index.ts";

/** The visitor who sends a form, as far as the answer depends on them. */
export interface Sender {
  readonly visit: Visit;
  /** How the page with the form writes its numbers. */
  readonly locale: string;
  /** `<Form>` with JavaScript shows the answer itself. */
  readonly wantsJson: boolean;
  /** The page that the form is on. */
  readonly page: string;
  /** Where the form is in that page. */
  readonly place: string;
}

/** Reads it from the request, without the body. */
export function senderOf(
  { url: address, headers }: Request,
  form: string,
  site: SiteDefinition,
): Sender {
  const url = new URL(address);
  const from = headers.get("Referer");
  const page = from ? URL.parse(from) : null;
  const isOwn = page?.origin === url.origin;
  const here = isOwn ? page : url;
  const reads = headers.get("Accept-Language");
  const language = languageOfPage(here, reads, site);
  return {
    locale: localeOfPage(languageInAddress(here, site.languages) ?? reads ?? "", site),
    visit: { url, params: {}, headers, language, remembers: null, framed: false },
    wantsJson: headers.get("Accept")?.includes("application/json") === true,
    page: isOwn ? page.pathname + page.search : "/",
    place: `#${encodeURIComponent(formAnchor(form))}`,
  };
}

const always = { "Cache-Control": "no-store" };

/** `thanks` is what staff say in the place of the page. A page that loads again asks for it itself. */
export function sent(
  { visit, wantsJson, page, place }: Sender,
  form: string,
  thanks: string | null,
) {
  if (wantsJson)
    return Effect.succeed(
      HttpServerResponse.jsonUnsafe({ sent: true, thanks }, { headers: always }),
    );
  const back = new URL(page, visit.url);
  back.searchParams.set("sent", form);
  return goOn(visit, back.pathname + back.search + place);
}

interface Mistakes {
  readonly status: number;
  readonly message: string;
  readonly errors?: readonly {
    /** The name of the input. */
    readonly field: string;
    readonly label: string;
    readonly message: string;
  }[];
}

/** Says what is wrong. A browser that goes back still has what was typed. */
export function notSent(
  { visit, wantsJson, page, place }: Sender,
  { status, message, errors = [] }: Mistakes,
) {
  if (wantsJson) {
    const byInput = Object.fromEntries(errors.map((error) => [error.field, error.message]));
    return Effect.succeed(
      HttpServerResponse.jsonUnsafe({ message, errors: byInput }, { status, headers: always }),
    );
  }
  const say = forVisitors.in(visit.language);
  const list = errors.map(
    (error) => html`<li><strong>${error.label}</strong><br />${error.message}</li>`,
  );
  return show(visit, {
    title: say("form.title"),
    status,
    body: html`<p class="lead">${message}</p>
      ${
        list.length > 0 &&
        html`<ul>
          ${list}
        </ul>`
      }
      <p><a href="${page}${place}">${say("back")}</a></p>`,
  });
}
