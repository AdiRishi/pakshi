import { createFileRoute, Link } from "@tanstack/react-router";

import { pageHead } from "../heads";
import { words } from "../languages";
import { listAuthors } from "../pages";

export const Route = createFileRoute("/$language/auteurs/")({
  loader: ({ params }) => listAuthors({ data: params }),
  head: ({ params: { language } }) => pageHead(language, words[language].authors),
  component: Authors,
});

function Authors() {
  const { language } = Route.useParams();
  const authors = Route.useLoaderData();
  return (
    <div className="list-page">
      <h1>{words[language].authors}</h1>
      <p className="intro">{words[language].authorsIntro}</p>
      <dl className="index">
        {authors.map(({ id, name, slug, text }) => (
          <div key={id}>
            <dt>
              <Link to="/$language/auteurs/$slug" params={{ language, slug }}>
                {name}
              </Link>
            </dt>
            {text && <dd>{text}</dd>}
          </div>
        ))}
      </dl>
    </div>
  );
}
