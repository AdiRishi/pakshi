import { type Context, runIn } from "../calling/context.ts";

/** Pakshi's own redirects after payment and sign-in send no cross-site referrer. */
function arrival({ headers, url }: Request) {
  const from = headers.get("Sec-Fetch-Site");
  if (from === "same-origin" || new URL(url).searchParams.has("payment")) return null;
  const referring = URL.parse(headers.get("Referer") ?? "");
  const website = referring?.hostname ?? "";
  if (
    (from === "cross-site" && !website) ||
    website === new URL(url).hostname ||
    website === "accounts.google.com" ||
    website === "checkout.stripe.com"
  )
    return null;
  const country = headers.get("CF-IPCountry") ?? "";
  return {
    website:
      referring && /^https?:$/u.test(referring.protocol) && !/^[\d.]+$|:/u.test(website)
        ? website
        : "",
    country: country === "XX" ? "" : country,
  };
}

export function countPage(visit: Context, page: string, waitUntil?: (work: Promise<void>) => void) {
  return (request: Request, response: Response) => {
    if (
      request.method !== "GET" ||
      response.status !== 200 ||
      request.headers.get("Sec-Fetch-Dest") !== "document" ||
      request.headers.has("Sec-Purpose") ||
      request.headers.has("Purpose")
    )
      return;
    const analytics =
      visit.site.definition.analytics?.identity === "consent" && visit.visitor?.analytics;
    const visitor = {
      ...(analytics && { analytics }),
      session: analytics ? (visit.visitor?.session ?? null) : null,
      guest: null,
      preview: null,
      address: null,
    };
    const work = runIn({ ...visit, visitor }, async () => {
      const campaign = new URL(request.url).searchParams.get("utm_campaign");
      const known = visit.site.definition.analytics?.campaigns;
      await visit.site.ask("visits.count", {
        page,
        arrival: arrival(request),
        ...(campaign && known?.includes(campaign) && { campaign }),
      });
    }).catch(() => undefined);
    waitUntil?.(work);
  };
}
