import { createFileRoute } from "@tanstack/react-router";

import { StoryList } from "../components/story-list";
import { afterCursor } from "../heads";
import { openTopic } from "../pages";

export const Route = createFileRoute("/$language/sujets/$slug")({
  validateSearch: afterCursor,
  loaderDeps: ({ search }) => search,
  loader: ({ params, deps }) => openTopic({ ...params, ...deps }),
  head: ({ loaderData }) => ({ links: loaderData && [{ rel: "canonical", href: loaderData.url }] }),
  component: TopicPage,
});

function TopicPage() {
  const { language } = Route.useParams();
  const { name, intro, stories, older } = Route.useLoaderData();
  return (
    <div className="list-page">
      <header>
        <h1>{name}</h1>
        {intro && <p>{intro}</p>}
      </header>
      <StoryList stories={stories} older={older} language={language} />
    </div>
  );
}
