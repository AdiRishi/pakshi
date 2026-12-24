import { html, scriptHash } from "./files.js";

export function serveStudio(request: Request, siteOrigin?: string) {
  const url = new URL(request.url);
  const match = /^\/(?:projects\/[a-z0-9-]+\/staff\/)?studio(?:\/(.*))?$/u.exec(url.pathname);
  if (!match) return null;
  if (request.method !== "GET" && request.method !== "HEAD")
    return new Response(null, { status: 405, headers: { Allow: "GET, HEAD" } });
  if (match[1] === undefined) {
    url.pathname += "/";
    return Response.redirect(url.href, 308);
  }
  if (match[1] && match[1] !== "index.html") return new Response(null, { status: 404 });
  const preview = siteOrigin ? " " + new URL(siteOrigin).origin : "";
  return new Response(request.method === "HEAD" ? null : html, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
      "Content-Security-Policy": `default-src 'self'; script-src '${scriptHash}'; base-uri 'none'; frame-ancestors 'none'; object-src 'none'; form-action 'self'${preview}; style-src 'self' 'unsafe-inline'; font-src data:; img-src 'self' data: blob:`,
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
    },
  });
}
