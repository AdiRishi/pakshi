import { createFileRoute } from "@tanstack/react-router";
import { Image, RichText } from "pakshi/react";

import { openArticle } from "../news";

export const Route = createFileRoute("/$language/news/$slug")({
  loader: ({ params }) => openArticle(params),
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
