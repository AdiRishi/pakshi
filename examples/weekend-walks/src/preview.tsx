import type { Client } from "pakshi";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import type config from "../pakshi.config";
import { Notice } from "./components/notice";
import { LeaderView, WalkView } from "./components/walk";
import { defaultLocale, type Locale } from "./locale";
import { messages } from "./messages";

import css from "./preview.css?inline";

const headers = {
  "Cache-Control": "private, no-store",
  "Content-Security-Policy":
    "default-src 'none'; font-src 'self'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "X-Robots-Tag": "noindex",
};

function page(locale: Locale, title: string, children: ReactNode, status = 200) {
  const html = renderToStaticMarkup(
    <html lang={locale}>
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>{title}</title>
        <style dangerouslySetInnerHTML={{ __html: css }} />
      </head>
      <body>{children}</body>
    </html>,
  );
  return new Response(`<!doctype html>${html}`, {
    status,
    headers: { ...headers, "Content-Type": "text/html; charset=utf-8" },
  });
}

async function readToken(request: Request) {
  const fields = [...new URLSearchParams(await request.text())];
  const [field] = fields;
  return fields.length === 1 && field?.[0] === "token" ? field[1] : "";
}

export async function previewDraft(
  request: Request,
  content: Client<typeof config>["content"],
): Promise<Response> {
  if (request.method !== "POST") {
    return new Response(null, { status: 405, headers: { ...headers, Allow: "POST" } });
  }
  const type = request.headers.get("Content-Type")?.split(";")[0]?.trim().toLowerCase();
  if (type !== "application/x-www-form-urlencoded") {
    return new Response(null, { status: 415, headers });
  }
  const token = await readToken(request);
  if (!token) return new Response(null, { status: 400, headers });

  const draft = await content.preview(token, { fallback: true });
  if (!draft) {
    const t = messages[defaultLocale];
    return page(
      defaultLocale,
      t.previewUsed,
      <main className="bg-foam min-h-svh">
        <Notice title={t.previewUsed} hint={t.previewUsedHint} />
      </main>,
      410,
    );
  }

  const { locale } = draft;
  const t = messages[locale];
  const name = draft.collection === "walks" ? draft.data.title : draft.data.name;
  const leader =
    draft.collection === "walks" && draft.data.leaderId
      ? await content.leaders.get(draft.data.leaderId, { locale, fallback: true })
      : null;
  const photoId = draft.collection === "walks" ? draft.data.photo : undefined;
  const photo = photoId && draft.previewImages?.[photoId];
  return page(
    locale,
    [name, t.draft].filter(Boolean).join(" | "),
    <>
      <p className="bg-ink text-white">
        <span className="page block py-3">
          <strong>{t.draft}.</strong> {t.draftHint}
          {photoId && !photo && ` ${t.previewWithoutPhoto}`}
        </span>
      </p>
      <main>
        {draft.collection === "walks" ? (
          <WalkView
            walk={draft.data}
            leader={leader}
            photo={photo ? { src: photo.src, alt: draft.data.photoAlt || photo.alt } : undefined}
            locale={locale}
            contentLocale={locale}
            setOff={draft.data.startsAt !== undefined && draft.data.startsAt < new Date()}
          />
        ) : (
          <LeaderView leader={draft.data} locale={locale} />
        )}
      </main>
    </>,
  );
}
