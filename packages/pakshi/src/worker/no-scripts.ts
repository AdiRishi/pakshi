import { rewriter } from "./html-rewriter.ts";

/**
 * Takes out what TanStack Start adds to a page even without `<Scripts />`: links that load the site's
 * JavaScript early, and after the end of the page a copy of its data for that JavaScript.
 */
export function withoutScripts(page: Response) {
  let ended = false;
  return rewriter()
    .on('link[rel="modulepreload"]', { element: (link) => link.remove() })
    .on("html", {
      element: (html) =>
        html.onEndTag(() => {
          ended = true;
        }),
    })
    .on("script", {
      element(script) {
        if (ended) script.remove();
      },
    })
    .transform(page);
}
