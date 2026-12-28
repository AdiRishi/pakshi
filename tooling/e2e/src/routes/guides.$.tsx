import { createFileRoute } from "@tanstack/react-router";
import { seoHead } from "pakshi/react";

import { openGuide } from "../school";

export const Route = createFileRoute("/guides/$")({
  loader: ({ params }) => openGuide({ slug: params._splat ?? "" }),
  head: ({ loaderData }) => seoHead(loaderData?.seo),
  component: Guide,
});

function Guide() {
  const { language, title, parent } = Route.useLoaderData();
  return (
    <article lang={language}>
      {parent && <a href={parent.url}>{parent.title}</a>}
      <h1>{title}</h1>
    </article>
  );
}
