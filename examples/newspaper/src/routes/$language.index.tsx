import { createFileRoute } from "@tanstack/react-router";

import { onPhones } from "../components/photo";
import { Register, StoryTeaser } from "../components/stories";
import { frontHead } from "../heads";
import { words } from "../languages";
import { openFront } from "../pages";

export const Route = createFileRoute("/$language/")({
  loader: ({ params }) => openFront({ data: params }),
  head: ({ params, loaderData }) => frontHead(params.language, loaderData?.home),
  component: Front,
});

function Front() {
  const { language } = Route.useParams();
  const { main, newest } = Route.useLoaderData();
  const [lead, ...seconds] = main;
  if (!lead) return <p className="notice">{words[language].noStories}</p>;
  return (
    <div className="front">
      <div className="front-main">
        <StoryTeaser
          story={lead}
          edition={language}
          photo={`(min-width: 60rem) 46rem, ${onPhones}`}
          lead
        />
        <div className="seconds">
          {seconds.map((story) => (
            <StoryTeaser
              key={story.id}
              story={story}
              edition={language}
              photo="(min-width: 40rem) 22rem, 6.5rem"
            />
          ))}
        </div>
      </div>
      <section className="newest">
        <h2>{words[language].newest}</h2>
        <Register stories={newest} edition={language} />
      </section>
    </div>
  );
}
