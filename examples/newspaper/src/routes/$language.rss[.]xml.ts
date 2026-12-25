import { createFileRoute } from "@tanstack/react-router";

import { feed } from "../feeds";
import { newestStories } from "../stories";

export const Route = createFileRoute("/$language/rss.xml")({
  server: {
    handlers: {
      async GET({ params: { language } }) {
        const { stories } = await newestStories(language);
        return feed("La Vigie", `/${language}`, language, stories);
      },
    },
  },
});
