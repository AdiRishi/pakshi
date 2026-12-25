import besley from "@fontsource/besley/files/besley-latin-700-normal.woff2?url";
import { Asset, createRootRoute, Outlet, useParams, useTags } from "@tanstack/react-router";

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

/**
 * There is no `<Scripts />`, so the pages arrive without JavaScript. An old phone on a bad connection
 * reads them as soon as the text is there. Links and forms are plain HTML, and must stay so.
 */
function Document() {
  const { language = "fr" } = useParams({ strict: false });
  return (
    <html lang={language}>
      <head>
        <Head />
      </head>
      <body>
        <Outlet />
      </body>
    </html>
  );
}

/** `<HeadContent />` without the links that would load the JavaScript of the pages all the same. */
const Head = () =>
  useTags()
    .filter(({ tag, attrs }) => tag !== "link" || attrs?.["rel"] !== "modulepreload")
    .map((tag) => <Asset {...tag} key={JSON.stringify(tag)} />);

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
