import type { Client } from "pakshi";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";

import type config from "../pakshi.config";
import { ServiceList } from "./components/service-list";

import css from "./preview.css?inline";

const headers = {
  "Cache-Control": "private, no-store",
  "Content-Security-Policy":
    "default-src 'none'; font-src 'self'; img-src data:; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "X-Robots-Tag": "noindex",
};

function page(title: string, children: ReactNode, status = 200) {
  const html = renderToStaticMarkup(
    <html lang="en">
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

  const draft = await content.preview(token);
  if (!draft) {
    return page(
      "Preview expired",
      <main className="page section">
        <h1 className="heading">This preview has expired</h1>
        <p className="mt-6 text-lg">Open a new preview from Studio.</p>
      </main>,
      410,
    );
  }

  if (draft.collection !== "services") {
    return page(
      "No preview",
      <main className="page section">
        <h1 className="heading">This page has no preview yet</h1>
        <p className="mt-6 text-lg">Publish the entry to see it on the site.</p>
      </main>,
      404,
    );
  }

  return page(
    `${draft.data.name || "Untitled service"} | Draft`,
    <>
      <p className="bg-ink text-white">
        <span className="page block py-3">
          <strong className="font-semibold">Draft.</strong> Visitors cannot see these changes until
          you publish them.
        </span>
      </p>
      <main className="page section split">
        <h2 className="heading">Services</h2>
        <ServiceList services={[draft]} />
      </main>
    </>,
  );
}
