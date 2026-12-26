/**
 * Whether a page of the very address that somebody asks has sent this. Browsers say so, and no page
 * can change it. A page of a neighbouring subdomain is a stranger, although cookies travel with what
 * it sends, because for `SameSite` the two are one site.
 */
export function isFromOwnPage({ headers, url }: Pick<Request, "headers" | "url">) {
  const site = headers.get("Sec-Fetch-Site");
  // A browser from before 2023 only sends `Origin`, and only with what changes something.
  return site === null ? headers.get("Origin") === new URL(url).origin : site === "same-origin";
}
