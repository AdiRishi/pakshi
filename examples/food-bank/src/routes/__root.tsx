import { createRootRoute, HeadContent, Outlet, Scripts } from "@tanstack/react-router";

import css from "../styles.css?url";

export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { title: "Tamar Valley Food Bank" },
    ],
    links: [{ rel: "stylesheet", href: css }],
  }),
  notFoundComponent: () => (
    <main className="mx-auto max-w-xl px-4 py-20">
      <h1 className="text-5xl">This page isn’t here</h1>
      <p className="mt-4">
        A parcel only opens on its own day.{" "}
        <a href="/" className="font-bold underline underline-offset-4">
          Go to the start
        </a>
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
