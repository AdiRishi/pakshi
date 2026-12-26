import { directionOf } from "@repo/definition/texts";
import { readerFor } from "@repo/module/runtime";
import { Html, html } from "@repo/pages";
import * as Effect from "effect/Effect";

import type { Document, Registration } from "../contract/index.ts";
import { rulesOf } from "../rules/countries.ts";
import { drawDocument } from "./draw.ts";
import { stylesFor } from "./styles.ts";
import { titlesOf } from "./words.ts";

/** What stands above a document on a screen, and never on paper. */
interface OnScreen {
  readonly bar: Html;
  /** Allows the style and the script of this page and of no other. */
  readonly nonce: string;
  readonly script: string;
}

/** A whole page with one document. It loads nothing, so it is the same wherever it is printed. */
export const drawPage = Effect.fnUntraced(function* (
  document: Document,
  registration: Registration | null,
  onScreen: OnScreen | null = null,
) {
  const reader = yield* readerFor(document.language);
  const { title } = titlesOf(document, reader);
  const { paper } = rulesOf(document.seller.place.country);
  const nonce = onScreen && html` nonce="${onScreen.nonce}"`;
  return html`<!doctype html>
<html lang="${reader.tag}" dir="${directionOf(reader.tag)}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${title} ${document.number}</title>
<style${nonce}>${new Html(stylesFor(paper))}</style>
</head>
<body>
${onScreen?.bar}
${drawDocument(document, registration, reader)}
${onScreen && html`<script${nonce}>${new Html(onScreen.script)}</script>`}
</body>
</html>`.text;
});
