import { createFileRoute } from "@tanstack/react-router";

import { Photo } from "../components/photo";
import { StoryList } from "../components/story-list";
import { afterCursor } from "../heads";
import { openAuthor } from "../pages";

export const Route = createFileRoute("/$language/auteurs/$slug")({
  validateSearch: afterCursor,
  loaderDeps: ({ search }) => search,
  loader: ({ params, deps }) => openAuthor({ ...params, ...deps }),
  head: ({ loaderData }) => ({ links: loaderData && [{ rel: "canonical", href: loaderData.url }] }),
  component: AuthorPage,
});

function AuthorPage() {
  const { language } = Route.useParams();
  const { name, role, bio, portrait, stories, older } = Route.useLoaderData();
  return (
    <div className="list-page">
      <header>
        <h1>{name}</h1>
        {role && <p>{role}</p>}
        {portrait && <Photo image={portrait} sizes="9rem" />}
        {bio && <p>{bio}</p>}
      </header>
      <StoryList stories={stories} older={older} language={language} />
    </div>
  );
}
