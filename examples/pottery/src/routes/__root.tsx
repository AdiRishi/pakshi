import { createRootRoute, HeadContent, Link, Outlet, Scripts } from "@tanstack/react-router";

import { countBasket } from "../basket";

import css from "../styles.css?url";

export const Route = createRootRoute({
  loader: () => countBasket(),
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { name: "theme-color", content: "#e4e7e1" },
    ],
    links: [
      { rel: "stylesheet", href: css },
      { rel: "icon", href: "/favicon.svg" },
      {
        rel: "preload",
        href: "/fonts/cabin.woff2",
        as: "font",
        type: "font/woff2",
        crossOrigin: "anonymous",
      },
    ],
  }),
  notFoundComponent: () => (
    <main className="basket">
      <h1>This page doesn’t exist</h1>
      <p>
        <Link to="/">Go to the shelf</Link>
      </p>
    </main>
  ),
  component: Root,
});

function Root() {
  const count = Route.useLoaderData();
  return (
    <html lang="en-GB">
      <head>
        <HeadContent />
      </head>
      <body>
        <header className="top">
          <Link to="/" aria-label="Slake, the shelf">
            <svg viewBox="0 0 182 76" width="136" height="57" aria-hidden="true">
              <path d="M38 22C30 10 8 12 9 27s29 11 28 28S10 72 5 58M56 6c-1 22-1 42 1 62M92 40c-6-10-24-7-24 11s20 19 24 1M93 34c-1 14-1 26 4 34M112 6c-1 22 0 42 0 63M136 34c-8 10-16 14-23 17 9 3 17 9 25 18M150 52c10 0 23-2 22-10-2-12-23-10-23 10s19 20 27 10" />
            </svg>
          </Link>
          <Link to="/basket">Basket{count > 0 && ` (${count})`}</Link>
        </header>
        <Outlet />
        <Scripts />
      </body>
    </html>
  );
}
