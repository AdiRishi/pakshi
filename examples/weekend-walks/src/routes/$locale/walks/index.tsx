import { Link, createFileRoute } from "@tanstack/react-router";
import { z } from "zod";

import { bookingMessages } from "../../../booking-messages";
import { MonthGrid } from "../../../components/month-grid";
import { PrivateWalksLink } from "../../../components/private-walks-link";
import { SiteHeader } from "../../../components/site-header";
import { dayKey, formatDay, formatDistance, formatTime } from "../../../dates";
import { defaultLocale, locales } from "../../../locale";
import { messages } from "../../../messages";
import { calendarPage, listWalks, walkAddress } from "../../../walks";

export const Route = createFileRoute("/$locale/walks/")({
  validateSearch: z.object({ page: calendarPage.optional().catch(undefined) }),
  loaderDeps: ({ search: { page } }) => ({ page }),
  loader: async ({ context: { locale }, deps: { page } }) => ({
    locale,
    continued: page !== undefined,
    ...(await listWalks({ data: { locale, page } })),
  }),
  head: ({ loaderData }) => {
    if (!loaderData) return {};
    const { locale, origin, continued } = loaderData;
    const t = messages[locale];
    const title = `${t.calendar} | Weekend Walks`;
    const url = (to: string) => `${origin}/${to}/walks`;
    return {
      meta: [
        { title },
        { name: "description", content: t.calendarIntro },
        { property: "og:title", content: title },
        { property: "og:description", content: t.calendarIntro },
        { property: "og:type", content: "website" },
        { property: "og:url", content: url(locale) },
        ...(continued ? [{ name: "robots", content: "noindex, follow" }] : []),
      ],
      links: continued
        ? []
        : [
            { rel: "canonical", href: url(locale) },
            ...locales.map((other) => ({ rel: "alternate", hrefLang: other, href: url(other) })),
            { rel: "alternate", hrefLang: "x-default", href: url(defaultLocale) },
          ],
    };
  },
  component: Calendar,
});

type Walk = Awaited<ReturnType<typeof listWalks>>["walks"][number];

function groupByDay(walks: readonly Walk[]) {
  const months = new Map<string, Map<string, Walk[]>>();
  for (const walk of walks) {
    const day = dayKey(walk.data.startsAt);
    const month = day.slice(0, 7);
    const days = months.get(month) ?? new Map<string, Walk[]>();
    months.set(month, days.set(day, [...(days.get(day) ?? []), walk]));
  }
  return months;
}

function Calendar() {
  const { locale, asOf, walks, later } = Route.useLoaderData();
  const t = messages[locale];
  const months = walks.length > 0 ? groupByDay(walks) : new Map([[dayKey(asOf).slice(0, 7), null]]);
  return (
    <>
      <SiteHeader locale={locale}>
        {locales
          .filter((other) => other !== locale)
          .map((other) => (
            <Link
              key={other}
              to="/$locale/walks"
              params={{ locale: other }}
              lang={other}
              hrefLang={other}
              className="link"
            >
              {messages[other].language}
            </Link>
          ))}
      </SiteHeader>
      <main>
        <header className="bg-foam">
          <div className="page pt-10 pb-14 sm:pt-16 sm:pb-20">
            <h1 className="display">{t.calendar}</h1>
            <p className="mt-6 max-w-[38rem] text-xl leading-relaxed">{t.calendarIntro}</p>
          </div>
        </header>
        <div className="page grid gap-20 py-14 sm:py-20 lg:gap-28">
          {[...months].map(([month, days]) => (
            <section
              key={month}
              aria-labelledby={`month-${month}`}
              className="grid items-start gap-10 lg:grid-cols-[19rem_minmax(0,1fr)] lg:gap-24"
            >
              <div className="lg:sticky lg:top-10">
                <h2 id={`month-${month}`} className="mb-6 first-letter:uppercase">
                  {formatDay(`${month}-01`, locale, { month: "long", year: "numeric" })}
                </h2>
                <MonthGrid month={month} locale={locale} aria-labelledby={`month-${month}`}>
                  {(day) => {
                    const number = Number(day.slice(-2));
                    if (!days?.has(day)) return number;
                    return (
                      <a
                        href={`#${day}`}
                        aria-label={formatDay(day, locale, { day: "numeric", month: "long" })}
                      >
                        {number}
                      </a>
                    );
                  }}
                </MonthGrid>
              </div>
              {days ? (
                <ol className="grid gap-4 lg:pt-16">
                  {[...days].map(([day, walks]) => (
                    <li key={day} id={day} className="day">
                      <time dateTime={day} className="flex items-baseline gap-2 sm:block">
                        <span className="text-5xl leading-none font-extrabold tracking-[-0.06em] tabular-nums">
                          {Number(day.slice(-2))}
                        </span>
                        <span className="text-slate-700 sm:mt-2 sm:block">
                          {formatDay(day, locale, { weekday: "long" })}
                        </span>
                      </time>
                      <ul className="grid gap-6">
                        {walks.map((walk) => (
                          <WalkRow key={walk.id} walk={walk} />
                        ))}
                      </ul>
                    </li>
                  ))}
                </ol>
              ) : (
                <div className="lg:pt-16">
                  <h3 className="text-2xl font-bold tracking-tight">{t.noWalks}</h3>
                  <p className="mt-3 text-lg text-slate-700">{t.noWalksHint}</p>
                  <p className="mt-6 flex flex-wrap gap-x-8 gap-y-3 text-lg font-bold">
                    <PrivateWalksLink locale={locale}>{t.planPrivateWalk}</PrivateWalksLink>
                    <Link to="/$locale/request-a-date" params={{ locale }} className="link">
                      {bookingMessages[locale].title}
                    </Link>
                  </p>
                </div>
              )}
            </section>
          ))}
          {later && (
            <Link
              to="/$locale/walks"
              params={{ locale }}
              search={{ page: later }}
              className="link justify-self-start text-lg font-bold"
            >
              {t.laterWalks}
            </Link>
          )}
        </div>
      </main>
    </>
  );
}

function WalkRow({ walk }: { walk: Walk }) {
  const { locale } = Route.useLoaderData();
  const t = messages[locale];
  const { title, startsAt, meetingPoint, distanceKm } = walk.data;
  const lang = walk.locale === locale ? undefined : walk.locale;
  return (
    <li>
      <h3 lang={lang} className="text-2xl leading-tight font-bold tracking-tight">
        <Link
          to="/$locale/walks/$walk"
          params={{ locale, walk: walkAddress(walk) }}
          className="link"
        >
          {title}
        </Link>
      </h3>
      <p className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-lg">
        <time dateTime={startsAt.toISOString()} className="font-bold tabular-nums">
          {formatTime(startsAt, locale)}
        </time>
        <span lang={lang}>{meetingPoint}</span>
        {distanceKm !== undefined && (
          <span className="text-slate-700">{formatDistance(distanceKm, locale)}</span>
        )}
      </p>
      {lang && <p className="mt-1 text-slate-700">{t.onlyIn[lang]}</p>}
    </li>
  );
}
