import { onlyPreviewPath } from "@repo/definition/wire";
import type { Database } from "@repo/module/runtime";
import { cameFrom, html, returnAddress, show, type PageRoute, type Visit } from "@repo/pages";
import * as Effect from "effect/Effect";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

import type { Collections } from "../schema/collections.ts";
import { forVisitors } from "../texts/index.ts";
import { onlyLooks } from "./previews.ts";

const answer = Effect.fnUntraced(function* (visit: Visit) {
  if (!(yield* onlyLooks)) return HttpServerResponse.text("Not found", { status: 404 });
  const say = forVisitors.in(visit.language);
  const page = returnAddress(visit, cameFrom(visit));
  return yield* show(visit, {
    title: say("preview.only"),
    status: 403,
    // In a frame, the page is still there around it.
    body: html`<p class="lead">${say("preview.onlyWhy")}</p>
      ${!visit.framed && html`<p><a href="${page.href}">${say("back")}</a></p>`}`,
  });
});

/** What a visitor sees who presses a button that would change something, in any kind of preview. */
export const onlyPreview: PageRoute<Database | Collections> = {
  method: "GET",
  path: onlyPreviewPath,
  answer: (visit) => Effect.orDie(answer(visit)),
};
