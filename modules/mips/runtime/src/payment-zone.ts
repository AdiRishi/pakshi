export async function iframeSource(html: string) {
  const frames: string[] = [];
  const response = new HTMLRewriter()
    .on("iframe", {
      element(element) {
        frames.push(element.getAttribute("src") ?? "");
      },
    })
    .transform(new Response(html, { headers: { "content-type": "text/html; charset=utf-8" } }));
  await response.text();
  const [src] = frames;
  if (!src || frames.length !== 1) throw new Error("Expected one mIPS payment iframe.");
  return src.replaceAll("&amp;", "&");
}

export function paymentUrl(value: string, origin: string) {
  const url = URL.parse(value);
  if (!url || url.origin !== origin || url.username || url.password || url.protocol !== "https:") {
    throw new Error("Untrusted mIPS payment area.");
  }
  return url.href;
}
