import { Database } from "@repo/runtime";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

import { Collections } from "../schema/collections.ts";
import { endPreview, openPreview, previewLasts } from "./previews.ts";

/** Browsers only take the `__Host-` prefix and `Secure` with HTTPS, which localhost doesn't have. */
function cookieFor({ protocol, hostname }: URL, value: string, milliseconds: number) {
  const isLocal = protocol === "http:" && hostname === "localhost";
  return [
    `${isLocal ? "" : "__Host-"}pakshi-preview=${value}`,
    `Max-Age=${milliseconds / 1000}`,
    "Path=/",
    "HttpOnly",
    // The link is opened from Studio, which is another site.
    "SameSite=Lax",
    ...(isLocal ? [] : ["Secure"]),
  ].join("; ");
}

const goTo = (path: string, cookie: string) =>
  HttpServerResponse.raw(
    new Response(null, {
      status: 303,
      headers: {
        Location: path,
        "Set-Cookie": cookie,
        "Cache-Control": "no-store",
        "Referrer-Policy": "no-referrer",
      },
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
        return goTo(isOwn ? page.pathname + page.search : "/", cookieFor(new URL(url), "", 0));
      }).pipe(Effect.orDie, Effect.provideContext(services)),
    );
    yield* router.add(
      "GET",
      "/pakshi/preview/:link",
      Effect.gen(function* () {
        const { url } = yield* addressOf;
        const { link = "" } = yield* HttpRouter.params;
        const opened = yield* openPreview(link);
        if (opened) return goTo(opened.path, cookieFor(new URL(url), opened.browser, previewLasts));
        return HttpServerResponse.text(
          "This link works once, in one browser. Open the preview from Studio again.",
          { status: 410, headers: { "Cache-Control": "no-store" } },
        );
      }).pipe(Effect.orDie, Effect.provideContext(services)),
    );
  }),
);
