interface RewrittenElement {
  getAttribute(name: string): string | null;
  remove(): void;
  removeAndKeepContent(): void;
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
 * JavaScript early, and after the end of the page a copy of its data for that JavaScript. Browsers
 * with scripting enabled still hide noscript, so unwrap the native sign-in link on these pages.
 */
export function withoutScripts(page: Response) {
  let ended = false;
  return new HTMLRewriter()
    .on('link[rel="modulepreload"]', { element: (link) => link.remove() })
    .on("noscript[data-pakshi-sign-in]", { element: (tag) => tag.removeAndKeepContent() })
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

const hidden = (value: string | null) => /\b(?:noindex|none)\b/iu.test(value ?? "");

/** Read the actual page, including what a layout or the site's own server adds. */
export async function canIndex(response: Response) {
  const { status, headers } = response;
  if (
    status !== 200 ||
    !headers.get("Content-Type")?.includes("text/html") ||
    hidden(headers.get("X-Robots-Tag"))
  ) {
    await response.body?.cancel();
    return false;
  }
  let allowed = true;
  const page = new HTMLRewriter()
    .on("meta[name]", {
      element(tag) {
        if (
          tag.getAttribute("name")?.toLowerCase() === "robots" &&
          hidden(tag.getAttribute("content"))
        )
          allowed = false;
      },
    })
    .transform(response);
  await page.body?.pipeTo(new WritableStream());
  return allowed;
}
