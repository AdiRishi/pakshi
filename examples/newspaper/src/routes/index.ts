import { createFileRoute } from "@tanstack/react-router";
import { getCookie } from "@tanstack/react-start/server";

import { languages } from "../languages";
import { site } from "../site";

export const Route = createFileRoute("/")({
  server: {
    handlers: {
      /** The edition that this reader opened last. Before that, the browser's language. */
      GET() {
        const chosen = getCookie("edition");
        const language = languages.find((one) => one === chosen) ?? site.language;
        return new Response(null, {
          status: 302,
          headers: { Location: `/${language}`, Vary: "Accept-Language, Cookie" },
        });
      },
    },
  },
});
