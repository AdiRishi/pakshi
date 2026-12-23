import { Link, createFileRoute, notFound } from "@tanstack/react-router";

import { audioMessages } from "../../../audio-messages";
import { audioWalks, isWalkId } from "../../../audio-walks";
import { Notice } from "../../../components/notice";
import { primaryLinkClass } from "../../../components/plain-page";
import { SiteHeader } from "../../../components/site-header";
import { WalkView } from "../../../components/walk";
import { formatDate, formatTime } from "../../../dates";
import { defaultLocale, locales } from "../../../locale";
import { messages } from "../../../messages";
import { getWalk, walkAddress } from "../../../walks";

export const Route = createFileRoute("/$locale/walks/$walk")({
  loader: async ({ context: { locale }, params }) => {
    const found = await getWalk({ data: { locale, address: params.walk } });
    if (!found) throw notFound();
    return { locale, ...found };
  },
  head: ({ loaderData }) => {
    if (!loaderData) return {};
    const { walk, translations, photo, origin } = loaderData;
    const { title, summary, startsAt, meetingPoint } = walk.data;
    const url = (to: string) => `${origin}/${to}/walks/${encodeURIComponent(walkAddress(walk))}`;
    // An untranslated walk is the same page as its original.
    const canonical = url(walk.locale);
    const pageTitle = `${title} | Weekend Walks`;
    const description =
      summary ||
      [formatDate(startsAt, walk.locale), formatTime(startsAt, walk.locale), meetingPoint].join(
        ", ",
      );
    const translated = translations.filter((translation) => translation.translated);
    return {
      meta: [
        { title: pageTitle },
        { name: "description", content: description },
        { property: "og:title", content: pageTitle },
        { property: "og:description", content: description },
        { property: "og:type", content: "article" },
        { property: "og:url", content: canonical },
        ...(photo
          ? [
              { property: "og:image", content: origin + photo.src },
              { property: "og:image:alt", content: photo.alt },
            ]
          : []),
        {
          "script:ld+json": {
            "@context": "https://schema.org",
            "@type": "Event",
            name: title,
            description,
            startDate: startsAt.toISOString(),
            inLanguage: walk.locale,
            url: canonical,
            ...(photo && { image: origin + photo.src }),
            location: { "@type": "Place", name: meetingPoint, address: meetingPoint },
            organizer: { "@type": "Organization", name: "Weekend Walks", url: origin },
          },
        },
      ],
      links: [
        { rel: "canonical", href: canonical },
        ...translated.map(({ locale }) => ({
          rel: "alternate",
          hrefLang: locale,
          href: url(locale),
        })),
        ...(translated.some(({ locale }) => locale === defaultLocale)
          ? [{ rel: "alternate", hrefLang: "x-default", href: url(defaultLocale) }]
          : []),
      ],
    };
  },
  component: WalkPage,
  notFoundComponent: MissingWalk,
});

function WalkPage() {
  const { locale, walk, translations, photo, setOff } = Route.useLoaderData();
  const address = walkAddress(walk);
  const audio = audioMessages[locale];
  return (
    <>
      <SiteHeader locale={locale}>
        {locales
          .filter((other) => other !== locale)
          .map((other) => {
            const props = { lang: other, hrefLang: other, className: "link" };
            const { language } = messages[other];
            return translations.some((translation) => translation.locale === other) ? (
              <Link
                key={other}
                to="/$locale/walks/$walk"
                params={{ locale: other, walk: walkAddress(walk) }}
                {...props}
              >
                {language}
              </Link>
            ) : (
              <Link key={other} to="/$locale/walks" params={{ locale: other }} {...props}>
                {language}
              </Link>
            );
          })}
      </SiteHeader>
      <main>
        <WalkView
          walk={walk.data}
          leader={walk.data.leader}
          photo={photo}
          locale={locale}
          contentLocale={walk.locale}
          setOff={setOff}
        />
        {isWalkId(address) && (
          <section className="bg-foam">
            <div className="page flex flex-wrap items-center justify-between gap-x-16 gap-y-8 py-14 sm:py-16">
              <div>
                <h2>{audio.listenToWalk}</h2>
                <p className="mt-3 max-w-[34rem] text-lg leading-relaxed">
                  {audioWalks[address].intro[locale]}
                </p>
              </div>
              <Link
                to="/$locale/audio/$walk"
                params={{ locale, walk: address }}
                className={primaryLinkClass}
              >
                {audio.hearFirst}
              </Link>
            </div>
          </section>
        )}
      </main>
    </>
  );
}

function MissingWalk() {
  const { locale } = Route.useRouteContext();
  const t = messages[locale];
  return (
    <main className="bg-foam min-h-svh">
      <SiteHeader locale={locale} />
      <Notice title={t.notFound} hint={t.notFoundHint}>
        <Link to="/$locale/walks" params={{ locale }} className="link">
          {t.seeCalendar}
        </Link>
      </Notice>
    </main>
  );
}
