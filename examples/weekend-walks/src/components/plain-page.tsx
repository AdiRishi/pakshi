import type { ReactNode } from "react";

import type { Locale } from "../locale";
import { LanguageLinks } from "./language-links";
import { SiteHeader } from "./site-header";

interface PlainPageProps {
  locale: Locale;
  title: string;
  /** Sits beside the title. */
  aside?: ReactNode;
  intro?: ReactNode;
  children?: ReactNode;
}

export function PlainPage({ locale, title, aside, intro, children }: PlainPageProps) {
  return (
    <>
      <SiteHeader locale={locale}>
        <LanguageLinks locale={locale} />
      </SiteHeader>
      <main>
        <header className="bg-foam">
          <div className="page pt-8 pb-12 sm:pt-16 sm:pb-16">
            <div className="flex flex-wrap items-end justify-between gap-x-10 gap-y-6">
              <h1 className="display">{title}</h1>
              {aside}
            </div>
            {intro && <div className="mt-6 max-w-[38rem] text-xl leading-relaxed">{intro}</div>}
          </div>
        </header>
        <div className="page py-12 empty:hidden sm:py-16">{children}</div>
      </main>
    </>
  );
}

export const primaryLinkClass =
  "bg-ocean hover:bg-ink inline-block rounded-lg px-5 py-4 text-center font-bold text-white";
