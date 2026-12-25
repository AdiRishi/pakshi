import { Database } from "@repo/runtime";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

import { Collections } from "../schema/collections.ts";
import { endPreview, openPreview, previewLasts } from "./previews.ts";

/**
 * One cookie for a tab of its own, and one for the page beside Studio's editor. Studio is another
 * site, so a browser refuses the first one there. It keeps the second for Studio alone, and visits
 * to the site itself don't see it.
 */
function cookiesFor({ protocol, hostname }: URL, value: string, milliseconds: number) {
  // Browsers only take the `__Host-` prefix with HTTPS, which localhost doesn't have.
  const isLocal = protocol === "http:" && hostname === "localhost";
  const cookie = [
    `${isLocal ? "" : "__Host-"}pakshi-preview=${value}`,
    `Max-Age=${milliseconds / 1000}`,
    "Path=/",
    "HttpOnly",
  ].join("; ");
  return [
    `${cookie}; SameSite=Lax${isLocal ? "" : "; Secure"}`,
    `${cookie}; SameSite=None; Secure; Partitioned`,
  ];
}

const goTo = (path: string, cookies: readonly string[]) =>
  HttpServerResponse.raw(
    new Response(null, {
      status: 303,
      headers: [
        ["Location", path],
        ...cookies.map((cookie): [string, string] => ["Set-Cookie", cookie]),
        ["Cache-Control", "no-store"],
        ["Referrer-Policy", "no-referrer"],
      ],
    }),
  );

const addressOf = Effect.map(HttpServerRequest.HttpServerRequest, HttpServerRequest.toWeb).pipe(
  Effect.flatMap(Effect.orDie),
);

/** The links of `content.preview`, on the site's own domain. */
export const previewRoutes = HttpRouter.use(
  Effect.fnUntraced(function* (router) {
    const services = yield* Effect.context<Database | Collections>();
    yield* router.add(
      "GET",
      "/pakshi/preview/end",
      Effect.gen(function* () {
        const { url, headers } = yield* addressOf;
        yield* endPreview;
        const from = headers.get("Referer");
        const page = from && URL.canParse(from) ? new URL(from) : undefined;
        const isOwn = page?.origin === new URL(url).origin;
        return goTo(isOwn ? page.pathname + page.search : "/", cookiesFor(new URL(url), "", 0));
      }).pipe(Effect.orDie, Effect.provideContext(services)),
    );
    yield* router.add(
      "GET",
      "/pakshi/preview/:link",
      Effect.gen(function* () {
        const { url } = yield* addressOf;
        const { link = "" } = yield* HttpRouter.params;
        const opened = yield* openPreview(link);
        if (opened)
          return goTo(opened.path, cookiesFor(new URL(url), opened.browser, previewLasts));
        return HttpServerResponse.text(
          "This link works once, in one browser. Open the preview from Studio again.",
          { status: 410, headers: { "Cache-Control": "no-store" } },
        );
      }).pipe(Effect.orDie, Effect.provideContext(services)),
    );
  }),
);
