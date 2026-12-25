import * as Effect from "effect/Effect";

/** Only mIPS's own pages may appear inside Pakshi's page. */
export function pageOfMips(address: string) {
  const url = URL.parse(address);
  const trusted =
    url?.protocol === "https:" &&
    url.hostname.endsWith(".mips.mu") &&
    !url.username &&
    !url.password;
  return trusted ? url.href : null;
}

/**
 * mIPS answers with HTML for the page: a script and an `iframe`. We show only the address of the
 * frame, so nothing from outside runs in Pakshi's page. `null` if there isn't exactly one.
 */
export const frameIn = (html: string) =>
  Effect.promise(async () => {
    const frames: string[] = [];
    await new HTMLRewriter()
      .on("iframe", {
        element(element) {
          frames.push(element.getAttribute("src") ?? "");
        },
      })
      .transform(new Response(html))
      .text();
    const [address] = frames;
    if (address === undefined || frames.length !== 1) return null;
    return pageOfMips(address.replaceAll("&amp;", "&"));
  });
