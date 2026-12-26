import { createRootRoute, HeadContent, Link, Outlet, Scripts } from "@tanstack/react-router";
import type { ReactNode } from "react";

import { openDoor } from "../pages/frame";

import css from "../styles.css?url";

export const Route = createRootRoute({
  loader: () => openDoor(),
  head: ({ loaderData }) => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { name: "robots", content: "noindex" },
      { title: `Pakshi at ${loaderData?.organization ?? ""}` },
    ],
    links: [
      { rel: "stylesheet", href: css },
      { rel: "icon", href: "/pakshi.svg", type: "image/svg+xml" },
    ],
  }),
  shellComponent: Document,
  component: Outlet,
  // It has no frame and no words of the reader, because what brings them is what failed.
  errorComponent: () => (
    <main className="mx-auto max-w-prose p-6">
      <h1 className="text-xl">This page can't open now</h1>
      <p className="mt-2">Your websites go on as before.</p>
      <button type="button" className="mt-2 underline" onClick={() => location.reload()}>
        Load it again
      </button>
    </main>
  ),
  notFoundComponent: () => (
    <main className="mx-auto max-w-prose p-6">
      <h1 className="text-xl">There is nothing at this address</h1>
      <p className="mt-2">
        <Link to="/sites" className="underline">
          Go to the sites
        </Link>
      </p>
    </main>
  ),
});

function Document({ children }: { readonly children: ReactNode }) {
  // An error page has none.
  const language = Route.useLoaderData({ select: (found) => found?.language ?? "en" });
  return (
    <html lang={language}>
      <head>
        <HeadContent />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  );
}
