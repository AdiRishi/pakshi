import type { PublishedForm } from "@pakshi/forms";
import { Link, useLocation } from "@tanstack/react-router";

import { audioMessages } from "../audio-messages";
import { bookingMessages } from "../booking-messages";
import { type Locale, defaultLocale, locales } from "../locale";
import { messages } from "../messages";
import { quietButtonClass } from "./account-fields";
import { Brand } from "./brand";
import { EnquiryForm } from "./enquiry-form";
import { Notice } from "./notice";
import { PrivateWalksLink } from "./private-walks-link";
import { SiteHeader } from "./site-header";

export function PrivateWalks({ form, locale }: { form: PublishedForm | null; locale: Locale }) {
  const t = messages[locale];
  return (
    <main className="min-h-svh lg:grid lg:grid-cols-2">
      <header className="harbour">
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2">
          <Brand />
          <nav className="flex flex-wrap gap-x-6 gap-y-2 font-medium">
            <Link to="/$locale/walks" params={{ locale }} className="link">
              {t.calendar}
            </Link>
            <Link to="/$locale/audio" params={{ locale }} className="link">
              {audioMessages[locale].audioWalks}
            </Link>
            {locales
              .filter((other) => other !== locale)
              .map((other) => (
                <PrivateWalksLink key={other} locale={other} lang={other}>
                  {messages[other].language}
                </PrivateWalksLink>
              ))}
          </nav>
        </div>
        <h1
          lang={locale === defaultLocale ? undefined : defaultLocale}
          className="mt-4 leading-none font-extrabold tracking-[-0.065em] lg:mt-7"
        >
          Harbour Loop
        </h1>
        <Link
          to="/$locale/audio/$walk"
          params={{ locale, walk: "harbour-loop" }}
          className="link mt-6 hidden text-xl font-bold lg:inline-block"
        >
          {audioMessages[locale].hearFirst}
        </Link>
      </header>
      <section className="mx-auto w-full max-w-[34rem] px-6 py-6 sm:px-12 sm:py-14 lg:pt-[4vw]">
        <div className="border-ink/15 mb-8 flex flex-wrap items-center justify-between gap-x-6 gap-y-3 border-b pb-6 sm:mb-10 sm:pb-8">
          <p className="font-medium">{bookingMessages[locale].datesInMind}</p>
          <Link to="/$locale/request-a-date" params={{ locale }} className={quietButtonClass}>
            {bookingMessages[locale].title}
          </Link>
        </div>
        {form ? <EnquiryForm publishedForm={form} locale={locale} /> : <p>{t.enquiriesClosed}</p>}
      </section>
    </main>
  );
}

export function PrivateWalksUnavailable({ locale }: { locale: Locale }) {
  const { pathname } = useLocation();
  const t = messages[locale];
  return (
    <main className="bg-foam min-h-svh">
      <SiteHeader locale={locale} />
      <Notice title={t.formUnavailable}>
        <a href={pathname} className="link">
          {t.retry}
        </a>
      </Notice>
    </main>
  );
}
