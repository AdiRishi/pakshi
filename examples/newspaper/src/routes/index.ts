import { createFileRoute } from "@tanstack/react-router";
import { getCookie } from "@tanstack/react-start/server";

export const Route = createFileRoute("/")({
  server: {
    handlers: {
      /** The edition that this reader opened last. Before that, the browser's language. */
      GET({ request }) {
        const wanted = getCookie("edition") ?? request.headers.get("Accept-Language") ?? "";
        const language = /^en\b/i.test(wanted) ? "en" : "fr";
        return new Response(null, {
          status: 302,
          headers: { Location: `/${language}`, Vary: "Accept-Language, Cookie" },
        });
      },
    },
  },
});
