import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";

interface Contact {
  address: string;
  phone: string;
  email: string;
}

/** The public pages. */
export function SiteFrame({ info, children }: { info: Contact; children: ReactNode }) {
  return (
    <>
      <header className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-x-8 gap-y-2 px-4 py-4">
        <Link to="/" className="font-tag text-3xl leading-none font-extrabold">
          Tamar Valley Food Bank
        </Link>
        <nav className="flex gap-6 font-bold">
          <Link to="/help" className="py-2 underline-offset-4 hover:underline">
            How to help
          </Link>
          <Link to="/desk" className="py-2 underline-offset-4 hover:underline">
            Sign in
          </Link>
        </nav>
      </header>
      <main>{children}</main>
      <footer className="bg-ink mt-20 text-white">
        <div className="mx-auto flex max-w-6xl flex-wrap justify-between gap-8 px-4 py-10">
          <address className="whitespace-pre-line not-italic">{info.address}</address>
          <p>
            <a
              href={`tel:${info.phone.replaceAll(" ", "")}`}
              className="block py-1 underline underline-offset-4"
            >
              {info.phone}
            </a>
            <a href={`mailto:${info.email}`} className="block py-1 underline underline-offset-4">
              {info.email}
            </a>
          </p>
          <p className="max-w-sm">
            Partners and volunteers{" "}
            <Link to="/desk" className="underline underline-offset-4">
              sign in here
            </Link>
            .{" "}
            <Link to="/privacy" className="underline underline-offset-4">
              What we keep about people
            </Link>
          </p>
        </div>
      </footer>
    </>
  );
}
