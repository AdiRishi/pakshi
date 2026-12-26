/** A neighbouring subdomain is same-site and can send cookies. Only fall back to Origin when
 * the browser omits Fetch Metadata. Commands send neither header and need their own credentials. */
export function requestingPage({ headers, url }: Pick<Request, "headers" | "url">) {
  const site = headers.get("Sec-Fetch-Site");
  if (site !== null) return site === "same-origin" ? "own" : "other";
  const origin = headers.get("Origin");
  if (origin === null) return "unknown";
  return origin === new URL(url).origin ? "own" : "other";
}
