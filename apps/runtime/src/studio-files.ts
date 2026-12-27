import type { Fetcher } from "@cloudflare/workers-types";

/** For every file of Studio. `site` is the origin of the site. */
const protectionFor = (site: string) => ({
  "Content-Security-Policy": [
    "default-src 'self'",
    // A photo that is about to be uploaded, the QR code for an authenticator app, and the logo in the
    // preview of an email, which has the address of the site.
    `img-src 'self' blob: data: ${site}/pakshi/files/`,
    // TipTap and the lists that somebody sorts use inline styles.
    "style-src 'self' 'unsafe-inline'",
    // The page of the site beside the editor, a page of the site's own, and the label of a parcel,
    // which prints from a frame.
    `frame-src 'self' ${site} blob:`,
    "base-uri 'none'",
    "form-action 'self'",
    // No other page can show Studio inside itself and guide somebody's click.
    "frame-ancestors 'none'",
  ].join("; "),
  // The addresses of these pages can hold the secret of a link.
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
});

/** Vite puts a hash of the content into the names under it, so a browser can keep those files. */
export const studioAssets = "/studio/assets/";

interface Asked {
  readonly request: Request;
  /** The file among Studio's files, which can be another one than the address names. */
  readonly path: string;
  /** The main address of the site. */
  readonly siteAddress: string;
}

/** Answers with one of Studio's files, or says that there is none. */
export async function studioFile(
  files: Fetcher | undefined,
  { request, path, siteAddress }: Asked,
) {
  const answer = (response: Response, caching: string) => {
    const headers = new Headers(response.headers);
    const protection = protectionFor(new URL(siteAddress).origin);
    for (const [name, value] of Object.entries(protection)) headers.set(name, value);
    headers.set("Cache-Control", caching);
    return new Response(response.body, { status: response.status, headers });
  };
  const missing = (text: string) => answer(new Response(text, { status: 404 }), "no-store");
  if (!files) return missing("This Runtime was built without Studio.");
  const found = await files.fetch(new URL(path, request.url).href, {
    headers: [...request.headers],
  });
  if (found.status === 404) return missing("Not found");
  const lasts = path.startsWith(studioAssets);
  return answer(found, lasts ? "public, max-age=31536000, immutable" : "no-cache");
}

/** The sandbox also applies when this address is opened outside the iframe. No session or network. */
export function studioFrame() {
  return new Response(
    `<!doctype html><meta charset="utf-8"><body><div id="root"></div>
<script>
if (parent !== window) addEventListener("message", event => {
  if (event.source !== parent) return;
  const style = document.createElement("style");
  style.textContent = event.data.css;
  document.head.append(style);
  const script = document.createElement("script");
  script.textContent = event.data.frame;
  document.body.append(script);
  window.startPage(event.data, event.ports[0]);
}, { once: true });
</script>`,
    {
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        "Referrer-Policy": "no-referrer",
        "Content-Security-Policy": [
          "sandbox allow-scripts",
          "frame-ancestors 'self'",
          "default-src 'none'",
          "img-src data:",
          "script-src 'unsafe-inline'",
          "style-src 'unsafe-inline'",
          "base-uri 'none'",
          "form-action 'none'",
        ].join("; "),
      },
    },
  );
}
