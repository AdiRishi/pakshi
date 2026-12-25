import { Site, type Call, type Database } from "@repo/module/runtime";
import { html, type Html } from "@repo/pages";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import type { Collections } from "../schema/collections.ts";
import { countFiles, pagesInFile, type SitePage } from "./entries.ts";

const xml = ({ text }: Html) =>
  HttpServerResponse.text(`<?xml version="1.0" encoding="UTF-8"?>\n${text}`, {
    contentType: "application/xml",
  });

const namespace = "http://www.sitemaps.org/schemas/sitemap/0.9";

const listPages = (pages: readonly SitePage[], address: string) => {
  const whole = (path: string) => new URL(path, address).href;
  return html`<urlset xmlns="${namespace}" xmlns:xhtml="http://www.w3.org/1999/xhtml">
    ${pages.map(
      ({ path, changedAt, languages }) =>
        html`<url
          ><loc>${whole(path)}</loc>${
            changedAt !== null && html`<lastmod>${new Date(changedAt).toISOString()}</lastmod>`
          }${
            languages.length > 1 &&
            languages.map(
              (other) =>
                html`<xhtml:link
                  rel="alternate"
                  hreflang="${other.language}"
                  href="${whole(other.path)}"
                />`,
            )
          }</url
        > `,
    )}</urlset
  >`;
};

const listFiles = (files: number, address: string) =>
  html`<sitemapindex xmlns="${namespace}">
    ${Array.from(
      { length: files },
      (_, index) => html`<sitemap><loc>${address}/sitemap.xml?file=${index + 1}</loc></sitemap> `,
    )}</sitemapindex
  >`;

const File = Schema.Struct({
  file: Schema.FiniteFromString.check(Schema.isInt(), Schema.isGreaterThan(0)),
});

const sitemap = Effect.gen(function* () {
  const { address } = yield* Site;
  const asked = yield* Effect.option(HttpServerRequest.schemaSearchParams(File));
  if (Option.isSome(asked)) return xml(listPages(yield* pagesInFile(asked.value.file), address));
  const files = yield* countFiles;
  return xml(files > 1 ? listFiles(files, address) : listPages(yield* pagesInFile(1), address));
});

const robots = Effect.map(Site, ({ address }) =>
  HttpServerResponse.text(`User-agent: *\nAllow: /\n\nSitemap: ${address}/sitemap.xml\n`),
);

/** What search engines read. The site passes these addresses on if it has no answer of its own. */
export const sitemapRoutes = HttpRouter.use(
  Effect.fnUntraced(function* (router) {
    const services = yield* Effect.context<Collections | Database | Site>();
    const answer = <E>(
      work: Effect.Effect<
        HttpServerResponse.HttpServerResponse,
        E,
        Collections | Database | Site | Call | HttpServerRequest.ParsedSearchParams
      >,
    ) => work.pipe(Effect.orDie, Effect.provideContext(services));
    yield* router.add("GET", "/sitemap.xml", answer(sitemap));
    yield* router.add("GET", "/robots.txt", answer(robots));
  }),
);
