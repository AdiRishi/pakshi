import type { Database } from "@repo/module/runtime";
import { goOn, html, pageRoutes, show, type Visit } from "@repo/pages";
import * as Effect from "effect/Effect";

import type { Collections } from "../schema/collections.ts";
import { onlyPreview } from "./only-preview.ts";
import { endPreview, openPreview, previewLasts } from "./previews.ts";

const words = {
  en: {
    title: "This preview is over",
    why: "Its link works once, in one browser. Open the preview from Studio again.",
  },
  fr: {
    title: "Cet aperçu est terminé",
    why: "Son lien fonctionne une fois, dans un seul navigateur. Rouvrez l'aperçu depuis Studio.",
  },
};

/** Studio's editor shows the page in a frame, and a browser refuses the first of these there. */
const keep = (value: string | null) => {
  const cookie = { kept: "preview", value, seconds: previewLasts / 1000 } as const;
  return [cookie, { ...cookie, inFrame: true }];
};

const open = Effect.fnUntraced(function* (visit: Visit) {
  const link = visit.url.pathname.split("/").at(-1) ?? "";
  const opened = yield* openPreview(link);
  if (opened) return yield* goOn(visit, opened.path, keep(opened.browser));
  const { title, why } = words[visit.language.texts];
  const body = html`<p class="lead">${why}</p>`;
  return yield* show(visit, { title, status: 410, body });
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
