import anek from "@fontsource-variable/anek-latin/files/anek-latin-latin-standard-normal.woff2?url";
import { createRootRoute, HeadContent, Outlet } from "@tanstack/react-router";
import { NoScripts } from "pakshi/react";

import { Masthead } from "../masthead";

import css from "../styles.css?url";

export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { name: "theme-color", content: "#ff6a13" },
      { title: "Scree Mountain Film Festival" },
    ],
    links: [
      { rel: "preload", href: anek, as: "font", type: "font/woff2", crossOrigin: "anonymous" },
      { rel: "stylesheet", href: css },
      { rel: "icon", href: "/favicon.svg", type: "image/svg+xml" },
    ],
  }),
  notFoundComponent: () => (
    <>
      <Masthead />
      <main id="main" className="missing">
        <h1>This page isn’t in the programme</h1>
        <p>Check the address, or find the screening by day and hall.</p>
        <a className="button" href="/#programme">
          See the full programme
        </a>
      </main>
    </>
  ),
  component: () => (
    <html lang="en-GB">
      <head>
        <HeadContent />
      </head>
      <body>
        <a className="skip-link" href="#main">
          Skip to content
        </a>
        <Outlet />
        <NoScripts />
      </body>
    </html>
  ),
});
