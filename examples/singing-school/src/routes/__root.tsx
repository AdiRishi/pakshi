import {
  createRootRoute,
  HeadContent,
  Link,
  Outlet,
  Scripts,
  useLocation,
} from "@tanstack/react-router";
import type { ReactNode } from "react";

import { Entrance } from "../components/Entrance";
import { openDoor } from "../pages";

import css from "../styles.css?url";

export const Route = createRootRoute({
  loader: () => openDoor(),
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1" },
      { name: "theme-color", content: "#124a86" },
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
    <main>
      <Entrance title="There is no door here" picture="key">
        <p>
          The page has moved or never was. <Link to="/">Go back to the music room</Link>
        </p>
      </Entrance>
    </main>
  ),
  errorComponent: () => (
    <main>
      <Entrance title="I am still tidying up in here" picture="coffee">
        <p>
          This page can’t open right now. Try again in a few minutes, or{" "}
          <Link to="/">start at the front</Link>.
        </p>
      </Entrance>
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

function Rooms() {
  const { signedIn, concert } = Route.useLoaderData();
  const link =
    "py-1.5 font-medium underline decoration-transparent decoration-[3px] underline-offset-8 hover:decoration-current data-[status=active]:decoration-mango";
  return (
    <>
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
    </>
  );
}

function House() {
  const { signedIn } = Route.useLoaderData();
  const { pathname } = useLocation();
  return (
    <>
      <header className="bg-silk text-jasmine">
        <div className="page flex items-center justify-between gap-6 py-4">
          <Link to="/" className="font-song text-2xl font-bold sm:text-3xl">
            Asha’s Music Room
          </Link>
          <nav className="hidden gap-x-8 lg:flex" aria-label="Main">
            <Rooms />
          </nav>
          <details key={pathname} className="relative lg:hidden">
            <summary className="list-none py-2 font-semibold underline underline-offset-4 [&::-webkit-details-marker]:hidden">
              Menu
            </summary>
            <nav
              className="bg-jasmine text-ink border-lac absolute top-full right-0 z-10 grid w-56 gap-1 border-t-8 px-5 py-4 text-xl"
              aria-label="Main"
            >
              <Rooms />
            </nav>
          </details>
        </div>
      </header>
      <div className="flex-1">
        <Outlet />
      </div>
      <footer className="bg-lac text-jasmine">
        <div className="hem bg-dawn h-20 [--next:var(--color-lac)]" />
        <div className="page grid items-end gap-x-16 gap-y-10 pt-10 pb-12 lg:grid-cols-[2fr_3fr]">
          <div className="grid gap-6">
            <p className="font-song text-3xl leading-tight font-bold">
              Shoes off, water ready, phone on silent. Except when it is me calling.
            </p>
            <nav className="flex flex-wrap gap-x-8 gap-y-1" aria-label="More">
              <Link to="/promises" className="py-1.5 underline underline-offset-4">
                What I promise you
              </Link>
              <a
                href="mailto:asha@musicroom.example"
                className="py-1.5 underline underline-offset-4"
              >
                Write to me
              </a>
              {signedIn && (
                <a href="/pakshi/sign-out" className="py-1.5 underline underline-offset-4">
                  Sign out
                </a>
              )}
            </nav>
          </div>
          <img src="/slippers.svg" alt="" className="w-full max-w-2xl lg:justify-self-end" />
        </div>
      </footer>
    </>
  );
}
