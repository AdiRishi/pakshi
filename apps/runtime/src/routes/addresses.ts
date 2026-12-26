import { placeForm } from "@repo/addresses/world";
import { chooseLanguage } from "@repo/definition/texts";
import { Call } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

import { calling } from "../calling.ts";

/** `language` is a tag, or what a browser asks for. */
const answer = Effect.fnUntraced(function* (languages: readonly [string, ...string[]] | null) {
  const { country = "" } = yield* HttpRouter.params;
  const { definition } = (yield* Call).release;
  const { headers, url } = yield* HttpServerRequest.HttpServerRequest;
  const asked = new URL(url, "https://pakshi.invalid").searchParams.get("language");
  const reader = chooseLanguage(asked ?? headers["accept-language"] ?? "", {
    ...definition,
    ...(languages && { languages }),
  });
  const form = placeForm(country, reader);
  if (!form) return HttpServerResponse.text("There is no such country.", { status: 404 });
  return HttpServerResponse.jsonUnsafe(form, {
    // A page asks each time that somebody chooses the country again.
    headers: { "Cache-Control": "public, max-age=3600", Vary: "Accept-Language" },
  });
});

const path = "/pakshi/addresses/:country";

/** What an address needs in one country, for a page of the site. */
export const addressRoute = HttpRouter.add("GET", path, answer(null));

/** The same for Studio, in its own languages. */
export const studioAddressRoute = HttpRouter.route(
  "GET",
  path,
  calling({ actor: "visitor" }, answer(["en", "fr"])).pipe(Effect.orDie),
);
