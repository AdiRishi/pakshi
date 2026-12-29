import { createFileRoute } from "@tanstack/react-router";

import { pageHead } from "../heads";
import { words } from "../languages";
import { listTopics } from "../pages";

export const Route = createFileRoute("/$language/sujets/")({
  loader: () => listTopics(),
  head: ({ params: { language } }) => pageHead(language, words[language].topics),
  component: Topics,
});

function Topics() {
  const { language } = Route.useParams();
  const topics = Route.useLoaderData();
  return (
    <div className="list-page">
      <header>
        <h1>{words[language].topics}</h1>
        <p>{words[language].topicsIntro}</p>
      </header>
      <dl className="index">
        {topics.map(({ id, name, url, text }) => (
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
