import { useLocation } from "@tanstack/react-router";
import type { ReactNode } from "react";

import { SiteHeader } from "./site-header";

export function Notice({ title, children }: { title: string; children: ReactNode }) {
  return (
    <>
      <SiteHeader />
      <main className="page section">
        <h1 className="heading">{title}</h1>
        <p className="mt-6 text-lg">{children}</p>
      </main>
    </>
  );
}

export function Unavailable() {
  const { href } = useLocation();
  return (
    <Notice title="This page did not load">
      <a href={href} className="link">
        Try again
      </a>
    </Notice>
  );
}
