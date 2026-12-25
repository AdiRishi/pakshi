import { createFileRoute } from "@tanstack/react-router";
import { seoHead } from "pakshi/react";

import { StoryList } from "../components/story-list";
import { afterCursor } from "../heads";
import { openTopic } from "../pages";

export const Route = createFileRoute("/$language/sujets/$slug")({
  validateSearch: afterCursor,
  loaderDeps: ({ search }) => search,
  loader: ({ params, deps }) => openTopic({ data: { ...params, ...deps } }),
  head: ({ loaderData }) => seoHead(loaderData?.seo),
  component: TopicPage,
});

function TopicPage() {
  const { language } = Route.useParams();
  const { name, intro, stories, older } = Route.useLoaderData();
  return (
    <div className="list-page">
      <h1>{name}</h1>
      {intro && <p className="intro">{intro}</p>}
      <StoryList stories={stories} older={older} language={language} />
    </div>
  );
}
