import { createFileRoute } from "@tanstack/react-router";

import { feed } from "../feeds";
import { sections } from "../sections";
import { storiesOfSection } from "../stories";

export const Route = createFileRoute("/$language/$section_/rss.xml")({
  server: {
    handlers: {
      async GET({ params: { language, section: slug } }) {
        const section = sections.find((one) => one.slug === slug);
        if (!section) return new Response("Not found", { status: 404 });
        const { stories } = await storiesOfSection(section.name, language);
        const name = language === "fr" ? section.name : section.english;
        return feed(`La Vigie, ${name}`, `/${language}/${slug}`, language, stories);
      },
    },
  },
});
