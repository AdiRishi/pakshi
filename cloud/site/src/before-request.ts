import { whichReleasePath } from "@repo/definition/hosting";
import { pickLanguage } from "@repo/definition/texts";
import { requestingPage } from "@repo/definition/wire";

/** Applies before TanStack, posted actions and Pakshi's own account pages. */
export function beforeRequest(request: Request) {
  const page = requestingPage(request);
  if (page === "own") return;
  const { method, headers } = request;
  const { pathname, searchParams } = new URL(request.url);
  if (method === "GET" && pathname === whichReleasePath) return;

  // The command uses its own login. A posted form can name a server function on any path.
  if (pathname.startsWith("/api/") && !searchParams.has("pakshi-action") && page === "unknown")
    return;

  // A bookmark or a link in an email opens a public document first. Only its own navigation
  // gets the private page, including when the address carries a return from Google.
  if (
    method === "GET" &&
    headers.get("Sec-Fetch-Mode") === "navigate" &&
    headers.get("Sec-Fetch-Dest") === "document"
  )
    return new Response("<!doctype html><script>location.replace(location.href)</script>", {
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Content-Security-Policy": "frame-ancestors 'none'",
        "Cache-Control": "no-store",
        "Referrer-Policy": "no-referrer",
      },
    });

  if (
    method === "GET" &&
    headers.get("Accept")?.includes("text/html") &&
    ![...headers.keys()].some((name) => name.toLowerCase().startsWith("sec-fetch-"))
  ) {
    const language = pickLanguage(headers.get("Accept-Language") ?? "", ["en", "fr"]);
    const message =
      language === "fr"
        ? "Votre navigateur est trop ancien pour ouvrir cette page. Mettez-le à jour et réessayez."
        : "Your browser is too old to open this page. Update your browser and try again.";
    return new Response(message, {
      status: 403,
      headers: { "Content-Language": language, "Cache-Control": "no-store" },
    });
  }

  return new Response(null, { status: 403 });
}
