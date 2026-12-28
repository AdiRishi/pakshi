import { createFileRoute } from "@tanstack/react-router";
import { Image, RichText, seoHead } from "pakshi/react";

import { openArticle } from "../school";

export const Route = createFileRoute("/news/$slug")({
  loader: ({ params }) => openArticle(params),
  head: ({ loaderData }) => seoHead(loaderData?.seo),
  component: Article,
});

function Article() {
  const { language, title, photo, body, next } = Route.useLoaderData();
  return (
    <article lang={language}>
      <h1>{title}</h1>
      <Image image={photo} priority />
      <RichText
        value={body}
        blocks={{
          quote: ({ words, who }) => (
            <blockquote>
              {words}
              <footer>{who}</footer>
            </blockquote>
          ),
        }}
      />
      {next && <a href={next}>Read next</a>}
    </article>
  );
}
