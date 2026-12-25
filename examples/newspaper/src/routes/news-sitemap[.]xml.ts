import { createFileRoute } from "@tanstack/react-router";

import { newsSitemap } from "../feeds";

export const Route = createFileRoute("/news-sitemap.xml")({
  server: { handlers: { GET: () => newsSitemap() } },
});
