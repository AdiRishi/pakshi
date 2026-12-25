/** Says why the page looks different, and how to get back to what everybody sees. */
const bar = `<div role="status" style="position:fixed;inset:auto 0 0;z-index:2147483647;display:flex;gap:1rem;justify-content:center;padding:.6rem 1rem;background:#1f2937;color:#fff;font:14px/1.4 system-ui,sans-serif">This is a preview. Only this browser shows the draft.<a href="/pakshi/preview/end" style="color:inherit">Close preview</a></div>`;

/**
 * A page with a draft in it, which nobody may keep: no cache, no search engine. The bar follows after
 * the rest of the page. Browsers move it into the body, and React leaves it alone there.
 */
export function asPreview(response: Response) {
  const isPage = response.headers.get("Content-Type")?.includes("text/html") === true;
  const adding = new TransformStream<Uint8Array, Uint8Array>({
    flush: (page) => page.enqueue(new TextEncoder().encode(bar)),
  });
  const body = isPage && response.body ? response.body.pipeThrough(adding) : response.body;
  const shown = new Response(body, response);
  shown.headers.set("Cache-Control", "private, no-store");
  shown.headers.set("X-Robots-Tag", "noindex");
  shown.headers.delete("ETag");
  if (isPage) shown.headers.delete("Content-Length");
  return shown;
}
