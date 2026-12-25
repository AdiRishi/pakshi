import { createRootRoute, HeadContent, Link, Outlet, Scripts } from "@tanstack/react-router";
import type { ReactNode } from "react";

import { openDoor } from "../pages";

import css from "../styles.css?url";

export const Route = createRootRoute({
  loader: () => openDoor(),
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { name: "theme-color", content: "#cfe2d3" },
      { title: "Asha’s Music Room" },
    ],
    links: [
      { rel: "stylesheet", href: css },
      { rel: "icon", href: "/window.svg", type: "image/svg+xml" },
    ],
  }),
  shellComponent: Shell,
  component: House,
  notFoundComponent: () => (
    <main className="page py-16">
      <h1>There is no door here</h1>
      <p className="mt-4">
        The page has moved or never was. <Link to="/">Go back to the music room</Link>
      </p>
    </main>
  ),
  errorComponent: () => (
    <main className="page py-16">
      <h1>I am still tidying up in here</h1>
      <p className="mt-4">
        This page can’t open right now. Try again in a few minutes, or{" "}
        <Link to="/">start at the front</Link>.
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

const link = "hover:text-floor data-[status=active]:text-floor py-1 font-medium";

function House() {
  const { signedIn, concert } = Route.useLoaderData();
  return (
    <>
      <header className="bg-wall">
        <div className="page flex flex-wrap items-baseline justify-between gap-x-8 gap-y-1 py-4">
          <Link to="/" className="font-song text-2xl font-bold">
            Asha’s Music Room
          </Link>
          <nav className="flex flex-wrap gap-x-5 text-base sm:gap-x-6 sm:text-lg" aria-label="Main">
            <Link to="/courses" className={link}>
              Courses
            </Link>
            <Link to="/classes" className={link}>
              Classes
            </Link>
            <Link to="/lessons" className={link}>
              Lessons alone
            </Link>
            <Link to="/membership" className={link}>
              Membership
            </Link>
            {concert && (
              <Link to="/concerts/$slug" params={{ slug: concert.slug }} className={link}>
                Concert
              </Link>
            )}
            <Link to="/you" className={link}>
              {signedIn ? "Your room" : "Come in"}
            </Link>
          </nav>
        </div>
      </header>
      <div className="flex-1">
        <Outlet />
      </div>
      <footer className="bg-floor text-jasmine border-teak mt-16 border-t-8">
        <div className="page flex flex-wrap justify-between gap-x-12 gap-y-4 py-10">
          <p className="max-w-sm">
            Shoes off, water ready, phone on silent. Except when it is me calling.
          </p>
          <nav className="flex flex-col gap-1" aria-label="More">
            <Link to="/promises" className="underline underline-offset-4">
              What I promise you
            </Link>
            <a href="mailto:asha@musicroom.example" className="underline underline-offset-4">
              Write to me
            </a>
            {signedIn && (
              <a href="/pakshi/sign-out" className="underline underline-offset-4">
                Sign out
              </a>
            )}
          </nav>
        </div>
      </footer>
    </>
  );
}
