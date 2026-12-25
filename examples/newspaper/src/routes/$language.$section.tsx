import { createFileRoute } from "@tanstack/react-router";

import { Flag } from "../components/flag";
import { StoryList } from "../components/story-list";
import { afterCursor, pageHead } from "../heads";
import { openSection } from "../pages";

export const Route = createFileRoute("/$language/$section")({
  validateSearch: afterCursor,
  loaderDeps: ({ search }) => search,
  loader: ({ params: { language, section }, deps }) =>
    openSection({ data: { language, slug: section, ...deps } }),
  head: ({ params, loaderData }) =>
    pageHead(
      params.language,
      params.language === "fr" ? loaderData?.section.name : loaderData?.section.english,
    ),
  component: SectionPage,
});

function SectionPage() {
  const { language } = Route.useParams();
  const { section, stories, older } = Route.useLoaderData();
  return (
    <div className="list-page">
      <h1 className="with-flag">
        <Flag name={section.flag} />
        {language === "fr" ? section.name : section.english}
      </h1>
      <StoryList stories={stories} older={older} language={language} />
    </div>
  );
}
