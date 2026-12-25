import { createRootRoute, HeadContent, Outlet, Scripts, useMatches } from "@tanstack/react-router";

import { Lost } from "../components/lost";

import css from "../styles.css?url";

export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { title: "Leela and Tomasz" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { name: "robots", content: "noindex" },
    ],
    links: [
      { rel: "stylesheet", href: css },
      { rel: "icon", href: "/marigold.svg", type: "image/svg+xml" },
    ],
  }),
  notFoundComponent: Lost,
  component: Document,
});

function Document() {
  const language = useMatches({
    select: (matches) =>
      matches.map(({ loaderData }) => loaderData).find((data) => data && "language" in data)
        ?.language,
  });
  return (
    <html lang={language ?? "en"}>
      <head>
        <HeadContent />
      </head>
      <body>
        <Outlet />
        <Scripts />
      </body>
    </html>
  );
}
