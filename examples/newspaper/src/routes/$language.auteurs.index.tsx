import { createFileRoute } from "@tanstack/react-router";

import { pageHead } from "../heads";
import { words } from "../languages";
import { listAuthors } from "../pages";

export const Route = createFileRoute("/$language/auteurs/")({
  loader: () => listAuthors(),
  head: ({ params: { language } }) => pageHead(language, words[language].authors),
  component: Authors,
});

function Authors() {
  const { language } = Route.useParams();
  const authors = Route.useLoaderData();
  return (
    <div className="list-page">
      <header>
        <h1>{words[language].authors}</h1>
        <p>{words[language].authorsIntro}</p>
      </header>
      <dl className="index">
        {authors.map(({ id, name, url, text }) => (
          <div key={id}>
            <dt>
              <a href={url}>{name}</a>
            </dt>
            {text && <dd>{text}</dd>}
          </div>
        ))}
      </dl>
    </div>
  );
}
