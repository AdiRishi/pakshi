import { createMemoryHistory, RouterProvider } from "@tanstack/react-router";
import type { TestVisitor } from "pakshi/testing";
import { renderToStaticMarkup } from "react-dom/server";

import { getRouter } from "../src/router";

interface Rewriter {
  on(
    selector: string,
    handlers: {
      element(element: {
        getAttribute(name: string): string | null;
        onEndTag(end: () => void): void;
      }): void;
      text?(chunk: { text: string; lastInTextNode: boolean }): void;
    },
  ): Rewriter;
  transform(response: Response): Response;
}
declare const HTMLRewriter: new () => Rewriter;

export const textIn = (html: string) =>
  html
    .replaceAll(/<[^>]+>/gu, " ")
    .replaceAll(/\s+/gu, " ")
    .replaceAll("&#x27;", "'")
    .replaceAll("&quot;", '"')
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")
    .replaceAll("&amp;", "&");

interface Row {
  text: string;
  links: string[];
  buttons: string[];
}

/** What somebody has in front of them at an address, with its real loaders and records. */
export async function draw(visitor: TestVisitor, address: string) {
  const page = await visitor.run(async () => {
    const router = getRouter();
    // Only a browser draws these pages otherwise.
    router.routesById["/_app"].options.ssr = true;
    router.update({ history: createMemoryHistory({ initialEntries: [address] }) });
    await router.load();
    return renderToStaticMarkup(<RouterProvider router={router} />);
  });
  const html = /<main[\s\S]*<\/main>/u.exec(page)?.[0] ?? "";
  const menu = /<nav aria-label="Menu"[\s\S]*?<\/nav>/u.exec(page)?.[0] ?? "";
  const rows: Row[] = [];
  const buttons: string[] = [];
  const checked: string[] = [];
  const links = new Map<string, string>();
  let row: Row | undefined;
  let label = "";
  await new HTMLRewriter()
    .on("main li", {
      element(item) {
        row = { text: "", links: [], buttons: [] };
        rows.push(row);
        item.onEndTag(() => {
          row = undefined;
        });
      },
      text(chunk) {
        if (row) row.text += chunk.text + (chunk.lastInTextNode ? " " : "");
      },
    })
    .on("main li a[href]", {
      element(link) {
        row?.links.push(link.getAttribute("href")!);
      },
    })
    .on('main input[type="radio"][checked]', {
      element(input) {
        checked.push(input.getAttribute("value")!);
      },
    })
    .on('main button:not([disabled]):not([aria-disabled="true"]), nav[aria-label="Menu"] a[href]', {
      element(control) {
        label = "";
        const href = control.getAttribute("href");
        control.onEndTag(() => {
          const name = textIn(label).trim();
          if (href !== null) links.set(name, href);
          else {
            buttons.push(name);
            row?.buttons.push(name);
          }
        });
      },
      text(chunk) {
        label += chunk.text;
      },
    })
    .transform(new Response(page))
    .text();
  for (const item of rows) item.text = textIn(item.text);
  return { html, text: textIn(html), menu: textIn(menu), links, rows, buttons, checked };
}
