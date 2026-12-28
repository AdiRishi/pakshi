import { Database, readerFor, log } from "@repo/module/runtime";
import { goOn, html, pageRoutes, show, type Visit } from "@repo/pages";
import * as Effect from "effect/Effect";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

import { findStored, isReady, openPdf, registrationOf, type Stored } from "../keeping/keep.ts";
import { zipOf } from "../reading/download.ts";
import { pagePath } from "../reading/named.ts";
import { fileName } from "../reading/one.ts";
import { forVisitors } from "../texts/index.ts";
import { drawPage } from "./page.ts";

/** Each of these belongs to one buyer, so nobody may keep a copy or say where it is. */
const always = {
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  "X-Robots-Tag": "noindex",
};

const send = (body: BodyInit, headers: Readonly<Record<string, string>>) =>
  HttpServerResponse.raw(new Response(body, { headers: { ...always, ...headers } }));

const secretIn = ({ params }: Visit) => params["secret"] ?? "";

const explain = (visit: Visit, status: number, title: "missing" | "registering") => {
  const say = forVisitors.in(visit.language);
  const body = html`<p class="lead">${say(`${title}Why`)}</p>`;
  return show(visit, { title: say(title), status, body });
};

/** Finds the document of an address, or answers why nobody can see it. */
const withDocument =
  <E, R>(
    answer: (
      stored: Stored,
      visit: Visit,
    ) => Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>,
  ) =>
  (visit: Visit) =>
    Effect.gen(function* () {
      const { sql, hasModule } = yield* Database;
      if (!hasModule("invoices")) return yield* explain(visit, 404, "missing");
      const [stored] = yield* findStored(sql`secret = ${secretIn(visit)}`);
      if (!stored) return yield* explain(visit, 404, "missing");
      if (!isReady(stored)) {
        if (
          !stored.fiscal ||
          stored.fiscal.status === "accepted" ||
          stored.fiscal.status === "rejected"
        )
          return yield* explain(visit, 404, "missing");
        const language = yield* readerFor(stored.content.document.language);
        return yield* explain({ ...visit, language }, 200, "registering");
      }
      return yield* answer(stored, visit);
    }).pipe(Effect.orDie);

const cantPrint = "cant-print";
const script = `document.getElementById("print").onclick=()=>print()`;

const showPage = withDocument(
  Effect.fnUntraced(function* (stored, { url }) {
    const { content } = stored;
    const registration = registrationOf(stored);
    const { document, secret } = content;
    const say = forVisitors.in(yield* readerFor(document.language));
    const nonce = crypto.randomUUID();
    const bar = html`<nav class="bar">
      ${url.searchParams.has(cantPrint) && html`<p role="status">${say("cantPrint")}</p>`}
      <button type="button" id="print">${say("print")}</button>
      <a href="${pagePath(secret)}/pdf">${say("save")}</a>
    </nav>`;
    const page = drawPage(content.written, registration, { bar, nonce, script });
    return send(page, {
      "Content-Type": "text/html; charset=utf-8",
      "Content-Security-Policy": `default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'`,
    });
  }),
);

const sendPdf = withDocument((stored, visit) =>
  openPdf(stored).pipe(
    Effect.map((file) =>
      send(file.body, {
        "Content-Type": "application/pdf",
        "Content-Length": String(file.size),
        "Content-Disposition": `inline; filename="${encodeURIComponent(fileName(stored.content.document.number, "pdf"))}"`,
      }),
    ),
    Effect.catchTag(["PrintFailed", "BucketDown"], (error) =>
      Effect.andThen(
        log.warning("Somebody asked for a PDF, and nobody could make it", error),
        goOn(visit, `${pagePath(secretIn(visit))}?${cantPrint}`),
      ),
    ),
  ),
);

const sendZip = (visit: Visit) =>
  Effect.gen(function* () {
    if (!(yield* Database).hasModule("invoices")) return yield* explain(visit, 404, "missing");
    const zip = yield* zipOf(visit.params["download"] ?? "");
    if (!zip) return yield* explain(visit, 404, "missing");
    return send(zip, {
      "Content-Type": "application/zip",
      "Content-Disposition": 'attachment; filename="invoices.zip"',
    });
  }).pipe(Effect.orDie);

/** Where buyers and staff open documents. Whoever has the address may see it. */
export const invoiceRoutes = pageRoutes([
  { method: "GET", path: "/pakshi/invoices/zip/:download", answer: sendZip },
  { method: "GET", path: "/pakshi/invoices/:secret", answer: showPage },
  { method: "GET", path: "/pakshi/invoices/:secret/pdf", answer: sendPdf },
]);
