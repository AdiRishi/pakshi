import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";

import { Bindings, Versions } from "../bindings.ts";
import { studioFile, studioFrame } from "../studio-files.ts";

const toStudio = HttpServerResponse.redirect("/studio/", { status: 302 });

/**
 * Every address of Studio is a page that Studio shows itself, and all of them are the same file.
 * Each version of the Runtime has its own, because the site's object can hold two. The files that
 * the page asks for never come here: the Worker in front of the object answers those.
 */
const serveStudio = Effect.gen(function* () {
  const request = yield* HttpServerRequest.toWeb(yield* HttpServerRequest.HttpServerRequest);
  const { ASSETS, SITE_ADDRESS: siteAddress } = yield* Bindings;
  // The router ignores a slash at the end, and the files need it.
  const { pathname } = new URL(request.url);
  if (pathname === "/studio") return toStudio;
  if (pathname === "/studio/page-frame") return HttpServerResponse.raw(studioFrame());
  const path = `/studio/v/${(yield* Versions).own}/`;
  return HttpServerResponse.raw(
    yield* Effect.promise(() => studioFile(ASSETS, { request, path, siteAddress })),
  );
});

export const studioRoutes = Layer.mergeAll(
  HttpRouter.add("GET", "/studio", serveStudio),
  HttpRouter.add("GET", "/studio/*", serveStudio),
  // What people type when they remember only the address.
  HttpRouter.add("GET", "/", Effect.succeed(toStudio)),
);
