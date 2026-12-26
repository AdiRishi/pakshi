import type { Database } from "@repo/module/runtime";
import { goOn, html, pageRoutes, show, type Visit } from "@repo/pages";
import * as Effect from "effect/Effect";

import type { Collections } from "../schema/collections.ts";
import { forVisitors } from "../texts/index.ts";
import { onlyPreview } from "./only-preview.ts";
import { endPreview, openPreview, previewLasts } from "./previews.ts";

/** Studio's editor shows the page in a frame, and a browser refuses the first of these there. */
const keep = (value: string | null) => {
  const cookie = { kept: "preview", value, seconds: previewLasts / 1000 } as const;
  return [cookie, { ...cookie, inFrame: true }];
};

const open = Effect.fnUntraced(function* (visit: Visit) {
  const link = visit.url.pathname.split("/").at(-1) ?? "";
  const opened = yield* openPreview(link);
  if (opened) return yield* goOn(visit, opened.path, keep(opened.browser));
  const say = forVisitors.in(visit.language);
  const body = html`<p class="lead">${say("preview.overWhy")}</p>`;
  return yield* show(visit, { title: say("preview.over"), status: 410, body });
});

const end = Effect.fnUntraced(function* (visit: Visit) {
  yield* endPreview;
  const from = URL.parse(visit.headers.get("Referer") ?? "");
  const page = from?.origin === visit.url.origin ? from.pathname + from.search : "/";
  return yield* goOn(visit, page, keep(null));
});

/** The links of `content.preview`, on the site's own domain. */
export const previewRoutes = pageRoutes<Database | Collections>([
  onlyPreview,
  { method: "GET", path: "/pakshi/preview/end", answer: (visit) => Effect.orDie(end(visit)) },
  { method: "GET", path: "/pakshi/preview/:link", answer: (visit) => Effect.orDie(open(visit)) },
]);

/** For a build that visitors don't get. It has no other page of Pakshi. */
export const onlyPreviewRoute = pageRoutes([onlyPreview]);
