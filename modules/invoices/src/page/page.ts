import { Html, html } from "@repo/pages";

import type { Registration } from "../contract/index.ts";
import { drawDocument } from "./draw.ts";
import { stylesFor } from "./styles.ts";
import type { Written } from "./written.ts";

/** What stands above a document on a screen, and never on paper. */
interface OnScreen {
  readonly bar: Html;
  /** Allows the style and the script of this page and of no other. */
  readonly nonce: string;
  readonly script: string;
}

/** A whole page with one document. It loads nothing, so it is the same wherever it is printed. */
export const drawPage = (
  written: Written,
  registration: Registration | null,
  onScreen: OnScreen | null = null,
) => {
  const { language, direction, title, number, paper } = written;
  const nonce = onScreen && html` nonce="${onScreen.nonce}"`;
  return html`<!doctype html>
<html lang="${language}" dir="${direction}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${title} ${number}</title>
<style${nonce}>${new Html(stylesFor(paper))}</style>
</head>
<body>
${onScreen?.bar}
${drawDocument(written, registration)}
${onScreen && html`<script${nonce}>${new Html(onScreen.script)}</script>`}
</body>
</html>`.text;
};
