import { createRootRoute, HeadContent, Link, Outlet, Scripts } from "@tanstack/react-router";
import type { ReactNode } from "react";

import { findVisitor } from "../pages";

import css from "../styles.css?url";

export const Route = createRootRoute({
  loader: () => findVisitor(),
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { name: "color-scheme", content: "light dark" },
      { title: "Pakshi Cloud" },
    ],
    links: [
      { rel: "stylesheet", href: css },
      { rel: "icon", href: "/pakshi.svg", type: "image/svg+xml" },
    ],
  }),
  shellComponent: Shell,
  component: Everything,
  notFoundComponent: () => (
    <main className="page py-14">
      <h1>There is nothing at this address</h1>
      <p className="mt-4">
        You may be signed in with another account.{" "}
        <Link to="/projects" className="link">
          See your projects
        </Link>
      </p>
    </main>
  ),
  errorComponent: () => (
    <main className="page py-14">
      <h1>This page can’t open now</h1>
      <p className="mt-4">
        Load it again in a minute. The websites of all projects go on as before.
      </p>
    </main>
  ),
});

function Shell({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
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

const item = "text-muted hover:text-ink data-[status=active]:text-ink py-2 font-medium";

function Everything() {
  const { signedIn, isAdministrator } = Route.useLoaderData();
  return (
    <>
      <header className="page flex items-center justify-between gap-4 py-4">
        <Link to={signedIn ? "/projects" : "/"} className="flex items-center gap-2.5 font-bold">
          <img src="/pakshi.svg" alt="" className="size-8" />
          Pakshi Cloud
        </Link>
        <nav className="flex gap-5" aria-label="Main">
          {signedIn ? (
            <>
              <Link to="/projects" className={item}>
                Projects
              </Link>
              {isAdministrator && (
                <Link to="/people" className={item}>
                  People
                </Link>
              )}
              <Link to="/account" className={item}>
                Account
              </Link>
            </>
          ) : (
            <a href="/sign-in?returnTo=/projects" className={item}>
              Sign in
            </a>
          )}
        </nav>
      </header>
      <Outlet />
    </>
  );
}
