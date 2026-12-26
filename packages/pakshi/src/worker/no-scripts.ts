interface RewrittenElement {
  remove(): void;
  onEndTag(handler: () => void): void;
}
/** Cloudflare's own class, which changes a page while it goes by. */
declare const HTMLRewriter: new () => HtmlRewriter;
interface HtmlRewriter {
  on(selector: string, handlers: { element(element: RewrittenElement): void }): HtmlRewriter;
  transform(response: Response): Response;
}

/**
 * Takes out what TanStack Start adds to a page even without `<Scripts />`: links that load the site's
 * JavaScript early, and after the end of the page a copy of its data for that JavaScript.
 */
export function withoutScripts(page: Response) {
  let ended = false;
  return new HTMLRewriter()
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
