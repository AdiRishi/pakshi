import { createRootRoute, HeadContent, Link, Outlet, Scripts } from "@tanstack/react-router";
import type { ReactNode } from "react";

import { quiet } from "../blocks/parts";
import { openDoor } from "../pages/frame";
import { Door } from "../screens/door";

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
    <Door title="This page can't open now">
      <p>Your sites don't need this page, and go on as before. Try again in a minute.</p>
      <button type="button" className={quiet} onClick={() => location.reload()}>
        Load it again
      </button>
    </Door>
  ),
  notFoundComponent: () => (
    <Door title="There is nothing at this address">
      <p>Check the link, or look for the page from the list of sites.</p>
      <Link to="/sites" className={quiet}>
        Go to the sites
      </Link>
    </Door>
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
