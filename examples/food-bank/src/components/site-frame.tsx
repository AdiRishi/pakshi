import { Link } from "@tanstack/react-router";
import type { ReactNode } from "react";

interface Contact {
  address: string;
  phone: string;
  email: string;
}

export function Phone({
  phone,
  className = "link",
  children = phone,
}: {
  phone: string;
  className?: string;
  children?: ReactNode;
}) {
  return (
    <a href={`tel:${phone.replaceAll(" ", "")}`} className={className}>
      {children}
    </a>
  );
}

/** The public pages. */
export function SiteFrame({ info, children }: { info: Contact; children: ReactNode }) {
  return (
    <>
      <header className="bg-custard">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-x-8 gap-y-3 px-4 py-4 sm:px-8">
          <Link
            to="/"
            className="font-tag rounded-xs bg-white px-3 pt-1.5 pb-2 text-3xl leading-none font-black"
          >
            Tamar Valley Food Bank
          </Link>
          <nav className="flex items-center gap-x-5 font-extrabold sm:gap-x-8">
            <Link
              to="/"
              hash="get-food"
              className="bg-pea hover:bg-ink rounded-lg px-3 py-2 text-white"
            >
              Need food?
            </Link>
            <Link to="/help" className="py-2 underline-offset-4 hover:underline">
              How to help
            </Link>
            <Link to="/desk" className="py-2 underline-offset-4 hover:underline">
              Sign in
            </Link>
          </nav>
        </div>
      </header>
      <main className="min-h-[60vh]">{children}</main>
      <footer className="bg-ink mt-20 text-white">
        <div className="mx-auto flex max-w-7xl flex-wrap justify-between gap-8 px-4 py-12 sm:px-8">
          <address className="whitespace-pre-line not-italic">{info.address}</address>
          <p>
            <Phone phone={info.phone} className="link block py-1" />
            <a href={`mailto:${info.email}`} className="link block py-1">
              {info.email}
            </a>
          </p>
          <p className="max-w-sm">
            Partners and volunteers{" "}
            <Link to="/desk" className="link">
              sign in here
            </Link>
            .{" "}
            <Link to="/privacy" className="link">
              What we keep about people
            </Link>
          </p>
        </div>
      </footer>
    </>
  );
}
