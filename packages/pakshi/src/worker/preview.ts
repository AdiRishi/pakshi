import { readerOf } from "@repo/definition/texts";

import { forStaff } from "../texts/index.ts";

/** The draft of an entry that staff look at. */
export interface Draft {
  /** Something in it isn't finished, so the page can't show it. */
  readonly isWhole: boolean;
}

/** Says why the page looks different, and for a draft how to get back to what everybody sees. */
function barIn(language: string, draft: Draft | null) {
  const speech = /^(?:fr|mfe)/u.test(language) ? "fr" : "en";
  const say = forStaff.in(readerOf(speech, {}));
  const texts = draft
    ? [say("draft"), ...(draft.isWhole ? [] : [say("unfinished")])]
    : [say("build")];
  const end = draft
    ? `<a href="/pakshi/preview/end" style="color:inherit;white-space:nowrap">${say("close")}</a>`
    : "";
  return `<div role="status" lang="${speech}" style="position:fixed;inset:auto 0 0;z-index:2147483647;display:flex;gap:1rem;justify-content:center;padding:.6rem 1rem;background:#1f2937;color:#fff;font:14px/1.4 system-ui,sans-serif">${texts.join(" ")}${end}</div>`;
}

/** Only the Studio that framed this draft may receive its field references or text. */
const tellStudio = (studio: string) => `<script>(() => {
  if (parent === window) return;
  const studio = ${JSON.stringify(studio)};
  const { port1, port2 } = new MessageChannel();
  const nodes = [...document.querySelectorAll("[data-pakshi-field]")];
  const fields = nodes.map(node => [node.dataset.pakshiField, node.childElementCount ? null : node.textContent]);
  const language = document.querySelector("main[lang],article[lang]")?.lang || document.documentElement.lang;
  parent.postMessage({ pakshi: "preview", language, fields }, studio, [port2]);
  port1.onmessage = ({ data }) => {
    if (data.top !== undefined) scrollTo(0, data.top);
    for (const [index, value] of data.changes ?? []) {
      const node = nodes[index];
      if (!node.childElementCount && node.textContent !== value) node.textContent = value;
    }
  };
  addEventListener("scroll", () => port1.postMessage(scrollY), { passive: true });
  addEventListener("click", (event) => {
    const { target } = event;
    if (!(target instanceof Element)) return;
    const field = target.closest("[data-pakshi-field]")?.getAttribute("data-pakshi-field");
    if (field !== undefined || target.closest("a,button")) event.preventDefault();
    if (field !== undefined) {
      event.stopImmediatePropagation();
      try {
        parent.postMessage({ pakshi: "pressed", field: JSON.parse(field) }, studio);
      } catch {}
      return;
    }
    const texts = [];
    for (let at = target; at && at !== document.body && texts.length < 4; at = at.parentElement) {
      const text = (at.innerText ?? "").trim();
      if (text && text.length < 5000) texts.push(text);
    }
    const image = target.closest("picture")?.querySelector("img") ?? target;
    parent.postMessage({ pakshi: "pressed", texts, image: image.currentSrc || null }, studio);
  }, true);
})()</script>`;

/** Adds the bar in the language that the page says it is in, once the whole page has gone by. */
function addBar(draft: Draft | null, studio: string | null) {
  const decoder = new TextDecoder();
  let start = "";
  return new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, page) {
      if (!start.includes("<body")) start += decoder.decode(chunk, { stream: true });
      page.enqueue(chunk);
    },
    flush(page) {
      const [, language = ""] = /<html[^>]*\slang=["']?([\w-]+)/iu.exec(start) ?? [];
      const bar = barIn(language.toLowerCase(), draft);
      page.enqueue(new TextEncoder().encode(draft && studio ? bar + tellStudio(studio) : bar));
    },
  });
}

/**
 * A page with a draft in it, or for `null` a page of a build that visitors don't get. Nobody may keep
 * it: no cache, no search engine. The bar follows after the rest of the page. Browsers move it into
 * the body, and React leaves it alone there.
 */
export function asPreview(response: Response, draft: Draft | null, studio: string | null) {
  const isPage = response.headers.get("Content-Type")?.includes("text/html") === true;
  const body =
    isPage && response.body ? response.body.pipeThrough(addBar(draft, studio)) : response.body;
  const shown = new Response(body, response);
  shown.headers.set("Cache-Control", "private, no-store");
  shown.headers.set("X-Robots-Tag", "noindex");
  shown.headers.delete("ETag");
  if (isPage) shown.headers.delete("Content-Length");
  return shown;
}
