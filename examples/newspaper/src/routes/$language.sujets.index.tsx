import { createFileRoute, Link } from "@tanstack/react-router";

import { pageHead } from "../heads";
import { words } from "../languages";
import { listTopics } from "../pages";

export const Route = createFileRoute("/$language/sujets/")({
  loader: ({ params }) => listTopics({ data: params }),
  head: ({ params: { language } }) => pageHead(language, words[language].topics),
  component: Topics,
});

function Topics() {
  const { language } = Route.useParams();
  const topics = Route.useLoaderData();
  return (
    <div className="list-page">
      <h1>{words[language].topics}</h1>
      <p className="intro">{words[language].topicsIntro}</p>
      <dl className="index">
        {topics.map(({ id, name, slug, text }) => (
          <div key={id}>
            <dt>
              <Link to="/$language/sujets/$slug" params={{ language, slug }}>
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
