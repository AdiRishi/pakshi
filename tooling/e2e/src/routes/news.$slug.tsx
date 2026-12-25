import { createFileRoute } from "@tanstack/react-router";
import { Image, RichText, seoHead } from "pakshi/react";

import { openArticle } from "../school";

export const Route = createFileRoute("/news/$slug")({
  loader: ({ params }) => openArticle({ data: params }),
  head: ({ loaderData }) => seoHead(loaderData?.seo),
  component: Article,
});

function Article() {
  const { title, photo, body } = Route.useLoaderData();
  return (
    <article>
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
    </article>
  );
}
