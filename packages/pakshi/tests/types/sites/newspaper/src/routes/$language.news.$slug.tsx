import { createFileRoute } from "@tanstack/react-router";
import { Image, RichText, seoHead } from "pakshi/react";

import type { Language } from "../languages";
import { openArticle } from "../news";

// SAFETY: The server function checks the language again.
export const Route = createFileRoute("/$language/news/$slug")({
  loader: ({ params }) =>
    openArticle({ data: { slug: params.slug, language: params.language as Language } }),
  head: ({ loaderData }) => seoHead(loaderData?.seo),
  component: ArticlePage,
});

function ArticlePage() {
  const article = Route.useLoaderData();
  return (
    <article>
      <p>{article.section?.name}</p>
      <h1>{article.title}</h1>
      <p>{article.authors.map(({ name }) => name).join(", ")}</p>
      <time dateTime={article.publishedAt.toISOString()}>
        {article.publishedAt.toLocaleDateString()}
      </time>
      <Image image={article.photo} priority />
      {article.opinionBy && <p>By {article.opinionBy}</p>}
      <RichText
        value={article.body}
        blocks={{
          photo: ({ photo, caption }) => (
            <figure>
              <Image image={photo} />
              {caption && <figcaption>{caption}</figcaption>}
            </figure>
          ),
          quote: ({ words, who }) => (
            <blockquote>
              {words} <cite>{who}</cite>
            </blockquote>
          ),
        }}
      />
    </article>
  );
}
