import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";

import { bindings } from "../bindings.ts";

const site = new URL(bindings.SITE_ADDRESS).origin;

/** For every file of Studio. */
const protection = {
  "Content-Security-Policy": [
    "default-src 'self'",
    // A photo that is about to be uploaded, the QR code for an authenticator app, and the logo in the
    // preview of an email, which has the address of the site.
    `img-src 'self' blob: data: ${site}/pakshi/files/`,
    // TipTap and the lists that somebody sorts use inline styles.
    "style-src 'self' 'unsafe-inline'",
    // The page of the site beside the editor.
    `frame-src ${site}`,
    "base-uri 'none'",
    "form-action 'self'",
    // No other page can show Studio inside itself and guide somebody's click.
    "frame-ancestors 'none'",
  ].join("; "),
  // The addresses of these pages can hold the secret of a link.
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
};

const answer = (response: Response, caching: string) => {
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(protection)) headers.set(name, value);
  headers.set("Cache-Control", caching);
  return HttpServerResponse.raw(new Response(response.body, { status: response.status, headers }));
};

const missing = (text: string) => answer(new Response(text, { status: 404 }), "no-store");

const toStudio = HttpServerResponse.redirect("/studio/", { status: 302 });

/**
 * Vite puts a hash of the content into the names under `assets`, so a browser can keep those. Every
 * other address is a page that Studio shows itself, and all of them are the same file.
 */
const serveStudio = Effect.gen(function* () {
  const request = yield* HttpServerRequest.toWeb(yield* HttpServerRequest.HttpServerRequest);
  const files = bindings.STUDIO;
  if (!files) return missing("This Runtime was built without Studio.");
  const { origin, pathname } = new URL(request.url);
  // The router ignores a slash at the end, and the files need it.
  if (pathname === "/studio") return toStudio;
  const isFile = pathname.startsWith("/studio/assets/");
  const response = yield* Effect.promise(() =>
    files.fetch(new URL(isFile ? pathname : "/studio/", origin).href, {
      headers: [...request.headers],
    }),
  );
  if (response.status === 404) return missing("Not found");
  return answer(response, isFile ? "public, max-age=31536000, immutable" : "no-cache");
});

export const studioRoutes = Layer.mergeAll(
  HttpRouter.add("GET", "/studio", serveStudio),
  HttpRouter.add("GET", "/studio/*", serveStudio),
  // What people type when they remember only the address.
  HttpRouter.add("GET", "/", Effect.succeed(toStudio)),
);
