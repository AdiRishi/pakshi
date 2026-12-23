import { Link } from "@tanstack/react-router";

import { shop } from "../shop";

export function SiteHeader() {
  return (
    <header className="page relative z-10 flex flex-wrap items-center justify-between gap-x-8 gap-y-3 py-6">
      <Link to="/" className="text-2xl font-extrabold tracking-[-0.05em]">
        {shop.name}
      </Link>
      <nav className="flex flex-wrap gap-x-6 gap-y-2 font-medium">
        <Link to="/book" className="link">
          Book a repair
        </Link>
        <Link to="/repairs" className="link">
          My repairs
        </Link>
      </nav>
    </header>
  );
}
