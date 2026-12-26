import { createFileRoute, Link } from "@tanstack/react-router";
import { Image } from "pakshi/react";

import { openSection } from "../news";

export const Route = createFileRoute("/$language/$slug")({
  loader: ({ params }) => openSection(params),
  component: SectionPage,
});

function SectionPage() {
  const { section, articles } = Route.useLoaderData();
  const { language } = Route.useParams();
  return (
    <main>
      <h1>{section.name}</h1>
      {articles.map((article) => (
        <Link key={article.id} to="/$language/news/$slug" params={{ language, slug: article.slug }}>
          <Image image={article.photo} />
          <h2>{article.title}</h2>
          <p>{article.intro}</p>
        </Link>
      ))}
    </main>
  );
}
