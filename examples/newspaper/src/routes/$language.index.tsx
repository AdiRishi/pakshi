import { createFileRoute } from "@tanstack/react-router";
import { seoHead } from "pakshi/react";

import { Register, StoryTeaser } from "../components/stories";
import { words } from "../languages";
import { openFront } from "../pages";

export const Route = createFileRoute("/$language/")({
  loader: ({ params }) => openFront({ data: params }),
  head({ params: { language }, loaderData }) {
    const { meta, links } = seoHead(loaderData?.seo);
    const feed = { rel: "alternate", type: "application/rss+xml", href: `/${language}/rss.xml` };
    return { meta, links: [...links, feed] };
  },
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
        <StoryTeaser story={lead} edition={language} lead />
        <div className="seconds">
          {seconds.map((story) => (
            <StoryTeaser key={story.id} story={story} edition={language} />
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
