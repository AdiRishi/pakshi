const words = {
  en: ["This is a preview. Only this browser shows the draft.", "Close preview"],
  fr: ["Ceci est un aperçu. Seul ce navigateur montre le brouillon.", "Fermer l'aperçu"],
} as const;

/** Says why the page looks different, and how to get back to what everybody sees. */
function barIn(language: string) {
  const speech = language.startsWith("fr") ? "fr" : "en";
  const [text, close] = words[speech];
  return `<div role="status" lang="${speech}" style="position:fixed;inset:auto 0 0;z-index:2147483647;display:flex;gap:1rem;justify-content:center;padding:.6rem 1rem;background:#1f2937;color:#fff;font:14px/1.4 system-ui,sans-serif">${text}<a href="/pakshi/preview/end" style="color:inherit">${close}</a></div>`;
}

/** Adds the bar in the language that the page says it is in, once the whole page has gone by. */
function addBar() {
  const decoder = new TextDecoder();
  let start = "";
  return new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, page) {
      if (!start.includes("<body")) start += decoder.decode(chunk, { stream: true });
      page.enqueue(chunk);
    },
    flush(page) {
      const [, language = ""] = /<html[^>]*\slang=["']?([\w-]+)/iu.exec(start) ?? [];
      page.enqueue(new TextEncoder().encode(barIn(language.toLowerCase())));
    },
  });
}

/**
 * A page with a draft in it, which nobody may keep: no cache, no search engine. The bar follows after
 * the rest of the page. Browsers move it into the body, and React leaves it alone there.
 */
export function asPreview(response: Response) {
  const isPage = response.headers.get("Content-Type")?.includes("text/html") === true;
  const body = isPage && response.body ? response.body.pipeThrough(addBar()) : response.body;
  const shown = new Response(body, response);
  shown.headers.set("Cache-Control", "private, no-store");
  shown.headers.set("X-Robots-Tag", "noindex");
  shown.headers.delete("ETag");
  if (isPage) shown.headers.delete("Content-Length");
  return shown;
}
