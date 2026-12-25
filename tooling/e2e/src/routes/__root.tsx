import { createRootRoute, HeadContent, Link, Outlet, Scripts } from "@tanstack/react-router";

import styles from "../school.css?url";

export const Route = createRootRoute({
  head: () => ({
    meta: [{ name: "viewport", content: "width=device-width, initial-scale=1" }],
    links: [{ rel: "stylesheet", href: styles }],
  }),
  component: () => (
    <html lang="en-GB">
      <head>
        <HeadContent />
      </head>
      <body>
        <header>
          <Link to="/">Mill Street School</Link>
          <Link to="/visit">Visit us</Link>
        </header>
        <Outlet />
        <Scripts />
      </body>
    </html>
  ),
});
