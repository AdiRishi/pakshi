import type { openStory } from "./pages";

type OpenStory = Awaited<ReturnType<typeof openStory>>;

/** What Google News reads about a story. */
export function newsArticle(story: OpenStory) {
  const { origin } = new URL(story.seo.url);
  return {
    "@context": "https://schema.org",
    "@type": "NewsArticle",
    headline: story.title,
    description: story.seo.description,
    url: story.seo.url,
    mainEntityOfPage: story.seo.url,
    image: story.photo ? [new URL(story.photo.url, origin).href] : [],
    datePublished: story.publishedAt,
    dateModified: story.changedAt,
    inLanguage: story.language,
    articleSection: story.section,
    isAccessibleForFree: true,
    author: story.authors.map(({ name, slug }) => ({
      "@type": "Person",
      name,
      url: `${origin}/fr/auteurs/${slug}`,
    })),
    publisher: {
      "@type": "NewsMediaOrganization",
      name: "La Vigie",
      url: origin,
      logo: { "@type": "ImageObject", url: `${origin}/logo.png` },
    },
  };
}
