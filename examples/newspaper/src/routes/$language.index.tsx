import { createFileRoute } from "@tanstack/react-router";

import { Bill, Register } from "../components/stories";
import { words } from "../languages";
import { openFront } from "../pages";

export const Route = createFileRoute("/$language/")({
  loader: () => openFront(),
  head: ({ params: { language } }) => ({
    links: [{ rel: "alternate", type: "application/rss+xml", href: `/${language}/rss.xml` }],
  }),
  component: Front,
});

function Front() {
  const { language } = Route.useParams();
  const { main, newest } = Route.useLoaderData();
  const [lead, ...seconds] = main;
  if (!lead) return <p className="notice">{words[language].noStories}</p>;
  return (
    <div className="front">
      <Bill story={lead} edition={language} lead />
      <div className="wall">
        {seconds.map((story) => (
          <Bill key={story.id} story={story} edition={language} />
        ))}
      </div>
      <section className="newest">
        <h2>{words[language].newest}</h2>
        <Register stories={newest} edition={language} />
      </section>
    </div>
  );
}
