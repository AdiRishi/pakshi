const words = {
  en: {
    build: "This is a preview. Nothing is saved, sent or paid here.",
    draft: "This is a preview. Only this browser shows the draft.",
    unfinished: "What isn't finished isn't here yet.",
    close: "Close preview",
  },
  fr: {
    build: "Ceci est un aperçu. Ici, rien n'est enregistré, envoyé ni payé.",
    draft: "Ceci est un aperçu. Seul ce navigateur montre le brouillon.",
    unfinished: "Ce qui n'est pas terminé n'y est pas encore.",
    close: "Fermer l'aperçu",
  },
} as const;

/** The draft of an entry that staff look at. */
export interface Draft {
  /** Something in it isn't finished, so the page can't show it. */
  readonly isWhole: boolean;
}

/** Says why the page looks different, and for a draft how to get back to what everybody sees. */
function barIn(language: string, draft: Draft | null) {
  const speech = language.startsWith("fr") ? "fr" : "en";
  const say = words[speech];
  const texts = draft ? [say.draft, ...(draft.isWhole ? [] : [say.unfinished])] : [say.build];
  const end = draft
    ? `<a href="/pakshi/preview/end" style="color:inherit;white-space:nowrap">${say.close}</a>`
    : "";
  return `<div role="status" lang="${speech}" style="position:fixed;inset:auto 0 0;z-index:2147483647;display:flex;gap:1rem;justify-content:center;padding:.6rem 1rem;background:#1f2937;color:#fff;font:14px/1.4 system-ui,sans-serif">${texts.join(" ")}${end}</div>`;
}

/** Adds the bar in the language that the page says it is in, once the whole page has gone by. */
function addBar(draft: Draft | null) {
  const decoder = new TextDecoder();
  let start = "";
  return new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, page) {
      if (!start.includes("<body")) start += decoder.decode(chunk, { stream: true });
      page.enqueue(chunk);
    },
    flush(page) {
      const [, language = ""] = /<html[^>]*\slang=["']?([\w-]+)/iu.exec(start) ?? [];
      page.enqueue(new TextEncoder().encode(barIn(language.toLowerCase(), draft)));
    },
  });
}

/**
 * A page with a draft in it, or for `null` a page of a build that visitors don't get. Nobody may keep
 * it: no cache, no search engine. The bar follows after the rest of the page. Browsers move it into
 * the body, and React leaves it alone there.
 */
export function asPreview(response: Response, draft: Draft | null) {
  const isPage = response.headers.get("Content-Type")?.includes("text/html") === true;
  const body = isPage && response.body ? response.body.pipeThrough(addBar(draft)) : response.body;
  const shown = new Response(body, response);
  shown.headers.set("Cache-Control", "private, no-store");
  shown.headers.set("X-Robots-Tag", "noindex");
  shown.headers.delete("ETag");
  if (isPage) shown.headers.delete("Content-Length");
  return shown;
}
