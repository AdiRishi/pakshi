import besley from "@fontsource/besley/files/besley-latin-700-normal.woff2?url";
import { createRootRoute, HeadContent, Outlet, useParams } from "@tanstack/react-router";
import { NoScripts } from "pakshi/react";

import { words } from "../languages";

import css from "../styles.css?url";

export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { name: "theme-color", content: "#13275c" },
      { title: "La Vigie" },
    ],
    links: [
      { rel: "preload", href: besley, as: "font", type: "font/woff2", crossOrigin: "anonymous" },
      { rel: "stylesheet", href: css },
      { rel: "icon", href: "/favicon.svg", type: "image/svg+xml" },
    ],
  }),
  notFoundComponent: NotFound,
  component: Document,
});

/** An old phone on a bad connection reads a page as soon as its text is there, so nothing may need JavaScript. */
function Document() {
  const { language = "fr" } = useParams({ strict: false });
  return (
    <html lang={language}>
      <head>
        <HeadContent />
      </head>
      <body>
        <Outlet />
        <NoScripts />
      </body>
    </html>
  );
}

function NotFound() {
  return (
    <main className="notice">
      <h1>{words.fr.notFound}</h1>
      <p lang="en">{words.en.notFound}</p>
      <p>
        <a href="/fr">La Vigie en français</a>
      </p>
      <p>
        <a href="/en" lang="en">
          La Vigie in English
        </a>
      </p>
    </main>
  );
}
