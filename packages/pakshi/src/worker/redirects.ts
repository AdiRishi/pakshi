interface WrittenRedirect {
  readonly isSerializedRedirect?: true;
  readonly href?: string;
}

/**
 * A server function sends a redirect as JSON, and TanStack Router takes every address of the site for
 * one of its routes. Pakshi's own pages aren't, so the browser has to load those as documents.
 *
 * TanStack doesn't promise the names of these headers and fields. They are as in
 * @tanstack/start-server-core 1.169.46. Without them the redirect goes on as it came.
 */
export async function leadToOwnPages(request: Request, response: Response) {
  const isAnswer =
    request.headers.get("x-tsr-serverfn") === "true" &&
    response.headers.get("Content-Type")?.startsWith("application/json") === true &&
    // TanStack marks what a function returned, and a redirect has neither mark.
    !response.headers.has("x-tss-serialized") &&
    !response.headers.has("x-tss-raw");
  if (!isAnswer) return response;
  const text = await response.text();
  if (!text) return new Response(null, response);
  // SAFETY: Whatever else it is, only these two are looked at, and it goes on as it came.
  const redirect = JSON.parse(text) as WrittenRedirect | null;
  const isOwn = redirect?.isSerializedRedirect && redirect.href?.startsWith("/pakshi/");
  return new Response(
    isOwn ? JSON.stringify({ ...redirect, reloadDocument: true }) : text,
    response,
  );
}

/** Leads an old address to the new one. Staff can give it up, so a browser has to ask again. */
export const movedTo = ({ href }: URL) =>
  new Response(null, { status: 301, headers: { Location: href, "Cache-Control": "no-cache" } });
