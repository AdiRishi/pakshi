import { directionOf } from "@repo/definition/texts";
import { type Json, type NewCookie, writeCookie } from "@repo/definition/wire";
import { Call } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Predicate from "effect/Predicate";

import { attributes, Html, html } from "../html.ts";
import { forVisitors } from "../texts/index.ts";
import { stylesFor } from "./styles.ts";
import type { Visit } from "./visit.ts";

/** A text is a whole `Set-Cookie` header that another library has written. */
type Cookies = readonly (NewCookie | string)[];

export interface Page {
  readonly title: string;
  /** What stands above the body, if it isn't the title. `null` for nothing. */
  readonly heading?: string | null;
  readonly body: Html;
  readonly status?: number;
  readonly cookies?: Cookies;
  /** For a page with several parts, such as an account. */
  readonly wide?: boolean;
  /** Other sites that a form of this page leads to, such as "https://accounts.google.com". */
  readonly formsLeadTo?: readonly string[];
  /** Loads the page again after so many seconds, without a script. */
  readonly refreshAfter?: number;
  /** Static layout rules supplied by the module. */
  readonly styles?: string;
  /** Runs when the page is there. It may load what `embeds` names. */
  readonly script?: string;
  /** Another company's part of this page, such as the form of a payment provider. */
  readonly embeds?: {
    /** Such as "https://*.razorpay.com". */
    readonly origins: readonly string[];
    readonly script?: string;
  };
}

/** Everything about these pages belongs to one person, so nobody may keep a copy. */
const always = {
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
  // With "no-referrer" a browser would hide where a form comes from.
  "Referrer-Policy": "same-origin",
};

const answer = (
  { url, remembers }: Visit,
  body: string | null,
  status: number,
  headers: Readonly<Record<string, string>>,
  cookies: Cookies = [],
) => {
  const all = new Headers({ ...always, ...headers });
  for (const cookie of cookies)
    all.append("Set-Cookie", Predicate.isString(cookie) ? cookie : writeCookie(cookie, url));
  if (remembers !== null)
    all.append(
      "Set-Cookie",
      writeCookie({ kept: "language", value: remembers, seconds: null }, url),
    );
  return HttpServerResponse.raw(new Response(body, { status, headers: all }));
};

/** Answers a script of the site's own page, with what it needs to go on. */
export const answerScript = (
  visit: Visit,
  data: Json,
  { status = 200, cookies }: { readonly status?: number; readonly cookies?: Cookies } = {},
) =>
  Effect.succeed(
    answer(visit, JSON.stringify(data), status, { "Content-Type": "application/json" }, cookies),
  );

/** A frame follows the site: it is only dark inside a page that is. It runs before anything shows. */
const followSite = `try{let s=getComputedStyle(frameElement).colorScheme;document.documentElement.style.colorScheme=s==="normal"?"light":s}catch{}`;

/** Shows a page of Pakshi, with its title as the heading and in the site's look. */
export const show = Effect.fnUntraced(function* (visit: Visit, page: Page) {
  const { name, pages } = (yield* Call).release.definition;
  const styles = stylesFor(pages.look) + (page.styles ?? "");
  const nonce = crypto.randomUUID();
  const { language, framed } = visit;
  const { title, heading = title } = page;
  // In a frame, the page around it has the first heading.
  const level = framed ? "h2" : "h1";
  const run = (code: string) => new Html(`<script nonce="${nonce}">${code}</script>`);
  const document = html`<!doctype html>
<html${attributes({ lang: language.tag, dir: directionOf(language.tag), class: framed && "framed" })}>
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${title} | ${name}</title>
${page.refreshAfter !== undefined && html`<meta http-equiv="refresh" content="${page.refreshAfter}" />`}
${framed && run(followSite)}
<style nonce="${nonce}">${new Html(styles)}</style>
</head>
<body>
<div${attributes({ class: page.wide ? "column wide" : "column" })}>
${!framed && html`<p class="site"><a href="/">${name}</a></p>`}
<main>
${heading !== null && new Html(`<${level} class="title">${html`${heading}`.text}</${level}>`)}
${page.body}
</main>
</div>
${page.embeds?.script !== undefined && html`<script nonce="${nonce}" src="${page.embeds.script}"></script>`}
${page.script !== undefined && run(page.script)}
</body>
</html>`;
  const { origins = [] } = page.embeds ?? {};
  const policy = [
    "default-src 'none'",
    ["script-src", `'nonce-${nonce}'`, ...origins].join(" "),
    ...(page.script === undefined && page.embeds?.script === undefined
      ? []
      : [["connect-src 'self'", ...origins].join(" ")]),
    ...(origins.length ? [["frame-src", ...origins].join(" ")] : []),
    `style-src 'nonce-${nonce}'`,
    ["img-src 'self'", ...origins].join(" "),
    "font-src 'self'",
    `form-action ${["'self'", ...(page.formsLeadTo ?? [])].join(" ")}`,
    "frame-ancestors 'self'",
    "base-uri 'none'",
  ].join("; ");
  const headers = {
    "Content-Type": "text/html; charset=utf-8",
    "Content-Security-Policy": policy,
  };
  return answer(visit, document.text, page.status ?? 200, headers, page.cookies);
});

/** Goes on to another page of Pakshi, in the same frame if there is one. */
export const goOn = (visit: Visit, path: string, cookies?: Cookies) =>
  Effect.succeed(answer(visit, null, 303, { Location: new URL(path, visit.url).href }, cookies));

/** Goes to a page of the site, or of somebody else. A frame leaves too, so that it isn't left inside. */
export const leave = Effect.fnUntraced(function* (visit: Visit, address: URL, cookies?: Cookies) {
  if (!visit.framed) return answer(visit, null, 303, { Location: address.href }, cookies);
  const say = forVisitors.in(visit.language);
  const body = html`<p>
    <a class="button" id="go" href="${address.href}" target="_top">${say("goOn")}</a>
  </p>`;
  return yield* show(visit, {
    title: say("done"),
    heading: null,
    body,
    ...(cookies && { cookies }),
    script: `top.location.replace(document.getElementById("go").href)`,
  });
});
