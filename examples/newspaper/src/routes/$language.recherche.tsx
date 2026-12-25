import { createFileRoute, Link } from "@tanstack/react-router";
import { z } from "zod";

import { LanguageNote, SectionLink } from "../components/stories";
import { pageHead } from "../heads";
import { words } from "../languages";
import { search } from "../pages";

export const Route = createFileRoute("/$language/recherche")({
  validateSearch: z.object({ q: z.coerce.string().max(200).catch("") }),
  loaderDeps: ({ search: { q } }) => ({ question: q }),
  loader: ({ params, deps }) => search({ data: { ...params, ...deps } }),
  head: ({ params: { language } }) => {
    const { meta } = pageHead(language, words[language].searchTitle);
    return { meta: [...meta, { name: "robots", content: "noindex" }] };
  },
  component: Search,
});

function Search() {
  const { language } = Route.useParams();
  const { q } = Route.useSearch();
  const { state, stories } = Route.useLoaderData();
  const text = words[language];
  return (
    <div className="list-page">
      <h1>{text.searchTitle}</h1>
      <form className="search-field large">
        <input
          name="q"
          type="search"
          defaultValue={q}
          required
          maxLength={200}
          aria-label={text.searchLabel}
        />
        <button>{text.search}</button>
      </form>
      {state === "empty" && <p>{text.searchHelp}</p>}
      {state === "wait" && <p role="alert">{text.searchWait}</p>}
      {state === "answered" && stories.length === 0 && <p>{text.searchNothing}</p>}
      <ol className="results">
        {stories.map((story) => (
          <li key={story.id}>
            <h2 lang={story.language}>
              <Link to="/$language/articles/$slug" params={{ language, slug: story.slug }}>
                {story.title}
              </Link>
            </h2>
            {story.passage && <p lang={story.language}>{story.passage}</p>}
            <p className="teaser-top">
              <SectionLink name={story.section} edition={language} />
              <time dateTime={story.publishedAt}>{story.day}</time>
              <LanguageNote language={story.language} edition={language} />
            </p>
          </li>
        ))}
      </ol>
    </div>
  );
}
