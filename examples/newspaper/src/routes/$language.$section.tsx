import { createFileRoute } from "@tanstack/react-router";

import { StoryList } from "../components/story-list";
import { afterCursor, pageHead } from "../heads";
import { openSection } from "../pages";

export const Route = createFileRoute("/$language/$section")({
  validateSearch: afterCursor,
  loaderDeps: ({ search }) => search,
  loader: ({ params, deps }) => openSection({ slug: params.section, ...deps }),
  head: ({ params, loaderData }) =>
    pageHead(params.language, loaderData?.section.names[params.language]),
  component: SectionPage,
});

function SectionPage() {
  const { language } = Route.useParams();
  const { section, stories, older } = Route.useLoaderData();
  return (
    <div className="list-page">
      <header data-paper={section.paper}>
        <h1>{section.names[language]}</h1>
      </header>
      <StoryList stories={stories} older={older} language={language} />
    </div>
  );
}
