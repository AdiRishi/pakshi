import { assets } from "./files.js";

export function serveStudio(request: Request) {
  const url = new URL(request.url);
  const match = /^\/(?:projects\/[a-z0-9-]+\/staff\/)?studio(?:\/(.*))?$/u.exec(url.pathname);
  if (!match) return null;
  if (request.method !== "GET" && request.method !== "HEAD")
    return new Response(null, { status: 405, headers: { Allow: "GET, HEAD" } });
  if (match[1] === undefined) {
    url.pathname += "/";
    return Response.redirect(url.href, 308);
  }
  const path = match[1] || "index.html";
  const file = assets.get(path);
  if (!file) return new Response(null, { status: 404 });
  return new Response(request.method === "HEAD" ? null : Uint8Array.fromBase64(file.data), {
    headers: {
      "Content-Type": file.type,
      "Cache-Control": path === "index.html" ? "no-store" : "private, max-age=31536000, immutable",
      "Content-Security-Policy":
        "default-src 'self'; base-uri 'none'; frame-ancestors 'none'; object-src 'none'; form-action 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:",
      "X-Content-Type-Options": "nosniff",
      "Referrer-Policy": "no-referrer",
    },
  });
}
