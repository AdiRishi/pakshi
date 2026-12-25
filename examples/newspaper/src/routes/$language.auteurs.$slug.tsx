import { createFileRoute } from "@tanstack/react-router";
import { seoHead } from "pakshi/react";

import { Photo } from "../components/photo";
import { StoryList } from "../components/story-list";
import { afterCursor } from "../heads";
import { openAuthor } from "../pages";

export const Route = createFileRoute("/$language/auteurs/$slug")({
  validateSearch: afterCursor,
  loaderDeps: ({ search }) => search,
  loader: ({ params, deps }) => openAuthor({ data: { ...params, ...deps } }),
  head: ({ loaderData }) => seoHead(loaderData?.seo),
  component: AuthorPage,
});

function AuthorPage() {
  const { language } = Route.useParams();
  const { name, role, bio, portrait, stories, older } = Route.useLoaderData();
  return (
    <div className="list-page">
      <h1>{name}</h1>
      {role && <p className="role">{role}</p>}
      {portrait && <Photo image={portrait} sizes="9rem" />}
      {bio && <p className="intro">{bio}</p>}
      <StoryList stories={stories} older={older} language={language} />
    </div>
  );
}
