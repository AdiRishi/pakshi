import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

/** For every file of Studio, whoever serves it. */
const protection = {
  // No other page can show Studio inside itself and guide somebody's click.
  "Content-Security-Policy": "frame-ancestors 'none'",
  // The addresses of these pages can hold the secret of a link.
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
};

/** Studio's own files will answer here. `/studio/invitation` and `/studio/new-password` are pages. */
const serveStudio = Effect.succeed(
  HttpServerResponse.text("This Runtime was built without Studio.", {
    status: 404,
    headers: protection,
  }),
);

export const studioRoutes = HttpRouter.add("GET", "/studio/*", serveStudio);
