import { createRootRoute, HeadContent, Outlet, Scripts } from "@tanstack/react-router";

import css from "../styles.css?url";

export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { title: "Cairn Field Station" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { name: "theme-color", content: "#0e2a54" },
    ],
    links: [
      { rel: "stylesheet", href: css },
      { rel: "icon", href: "/cairn.svg", type: "image/svg+xml" },
    ],
  }),
  notFoundComponent: () => (
    <main className="mx-auto max-w-2xl px-5 py-24">
      <h1 className="lettering text-5xl">This page isn’t on the plan</h1>
      <p className="mt-6">
        <a href="/">Go to the bunk chart</a>
      </p>
    </main>
  ),
  component: () => (
    <html lang="en-GB">
      <head>
        <HeadContent />
      </head>
      <body>
        <Outlet />
        <Scripts />
      </body>
    </html>
  ),
});
