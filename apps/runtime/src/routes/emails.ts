import { readerOf, write } from "@repo/definition/texts";
import { drawEmail, siteTemplates } from "@repo/email/runtime";
import { Call, studioLanguage } from "@repo/module/runtime";
import { html } from "@repo/pages";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";

import { emails as builtIn } from "../modules.ts";

const path = "/pakshi/emails";

const page = (body: string, headers: Record<string, string> = {}) =>
  HttpServerResponse.raw(
    new Response(body, {
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        ...headers,
      },
    }),
  );

/** What somebody chose above the list. */
const readChoice = Effect.gen(function* () {
  const { definition } = (yield* Call).release;
  const { url } = yield* HttpServerRequest.HttpServerRequest;
  const asked = new URL(url, "https://pakshi.invalid").searchParams;
  const { languages } = definition;
  const language = languages.find((one) => one === asked.get("language")) ?? languages[0];
  const show = asked.get("show") ?? "all";
  const emails = [...siteTemplates(definition), ...builtIn];
  const id = asked.get("email") ?? emails[0]?.id;
  return { definition, language, show, id, emails };
});

const ways = [
  ["all", "As designed"],
  ["words", "No pictures"],
  ["text", "Plain text"],
] as const;

const list = Effect.gen(function* () {
  const { definition, language, show, id: chosen, emails } = yield* readChoice;
  const english = readerOf("en", {});
  const to = (tag: string, way: string, email = chosen) =>
    `${path}?email=${email}&language=${tag}&show=${way}`;
  const link = (address: string, words: string, isChosen: boolean) =>
    html`<a href="${address}" ${isChosen && html`aria-current="true"`}>${words}</a> `;
  return page(
    html`<!doctype html>
      <html lang="en">
        <head>
          <meta charset="utf-8" />
          <meta name="viewport" content="width=device-width" />
          <title>Emails of ${definition.name}</title>
          <style>
            body {
              margin: 0;
              display: grid;
              grid-template-columns: 20rem 1fr;
              height: 100vh;
              font:
                0.9375rem/1.5 system-ui,
                sans-serif;
            }
            nav {
              padding: 1rem;
              overflow: auto;
            }
            nav ul {
              padding: 0;
              list-style: none;
            }
            a {
              color: inherit;
            }
            [aria-current] {
              font-weight: 700;
              text-decoration: none;
            }
            iframe {
              width: 100%;
              height: 100%;
              border: 0;
              border-left: 1px solid #ccc;
              background: #fff;
            }
          </style>
        </head>
        <body>
          <nav>
            <p>${definition.languages.map((tag) => link(to(tag, show), tag, tag === language))}</p>
            <p>${ways.map(([way, words]) => link(to(language, way), words, way === show))}</p>
            ${(["visitors", "staff"] as const).map(
              (reader) =>
                html`<h2>To ${reader}</h2>
                  <ul>
                    ${emails
                      .filter((email) => email.to === reader)
                      .map(
                        ({ id, title, when }) =>
                          html`<li>
                            ${link(to(language, show, id), write(title, english), id === chosen)}
                            <small>${write(when, english)}</small>
                          </li>`,
                      )}
                  </ul>`,
            )}
          </nav>
          <iframe
            src="${path}/${chosen}?language=${language}&amp;show=${show}"
            title="The email"
          ></iframe>
        </body>
      </html>`.text,
  );
});

const one = Effect.gen(function* () {
  const { id = "" } = yield* HttpRouter.params;
  const { definition, language, show, emails } = yield* readChoice;
  const email = emails.find((kind) => kind.id === id);
  if (!email) return HttpServerResponse.text("Pakshi has no such email.", { status: 404 });
  const reader =
    "readerFor" in email
      ? email.readerFor(language)
      : readerOf(email.to === "staff" ? studioLanguage(language) : language, definition);
  const { subject, html: designed, text } = (yield* drawEmail(email, reader)).composed;
  if (show === "text") return HttpServerResponse.text(`${subject}\n\n${text}`);
  // An email runs no scripts, and many mail programs load no pictures before somebody asks.
  const pictures = show === "words" ? "'none'" : "*";
  return page(designed, {
    "Content-Security-Policy": `default-src 'none'; style-src 'unsafe-inline'; img-src ${pictures}`,
  });
});

/** Every email of Pakshi as this site sends it, for whoever builds the site on their computer. */
export const emailRoutes = Layer.mergeAll(
  HttpRouter.add("GET", path, list),
  HttpRouter.add("GET", `${path}/:id`, one),
);
