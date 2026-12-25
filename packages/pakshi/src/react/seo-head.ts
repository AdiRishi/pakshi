import type { Seo } from "../data/entries.ts";

interface RouteHead {
  meta: { title?: string; name?: string; property?: string; content?: string }[];
  links: { rel: string; href: string; hrefLang?: string }[];
}

/** For `head` in a route: the title, description, share picture and address that search engines and social media read, as in `head: ({ loaderData }) => seoHead(loaderData?.seo)`. */
export function seoHead(seo: Seo | undefined): RouteHead {
  if (!seo) return { meta: [], links: [] };
  const { title, description, image, url, languages } = seo;
  return {
    meta: [
      { title },
      { name: "description", content: description },
      { property: "og:title", content: title },
      { property: "og:description", content: description },
      { property: "og:url", content: url },
      { name: "twitter:card", content: image ? "summary_large_image" : "summary" },
      ...(image
        ? [
            { property: "og:image", content: new URL(image.url, url).href },
            { property: "og:image:alt", content: image.alt },
          ]
        : []),
    ],
    links: [
      { rel: "canonical", href: url },
      ...languages.map(({ language, url: href }) => ({
        rel: "alternate",
        hrefLang: language,
        href,
      })),
    ],
  };
}
