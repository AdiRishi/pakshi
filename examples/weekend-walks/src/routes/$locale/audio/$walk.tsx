import { Link, createFileRoute, notFound, useRouter } from "@tanstack/react-router";
import { useEffect } from "react";

import { audioMessages } from "../../../audio-messages";
import { audioWalks, isWalkId } from "../../../audio-walks";
import { LanguageLinks } from "../../../components/language-links";
import { ListeningTrail } from "../../../components/listening-trail";
import { SiteHeader } from "../../../components/site-header";
import { WalkOffers } from "../../../components/walk-offers";
import { getListening } from "../../../listening";
import { getCatalogue } from "../../../shop";

export const Route = createFileRoute("/$locale/audio/$walk")({
  loader: async ({ context: { locale }, params: { walk } }) => {
    if (!isWalkId(walk)) throw notFound();
    const [listening, catalogue] = await Promise.all([
      getListening({ data: { walk } }),
      getCatalogue(),
    ]);
    const { product } = audioWalks[walk];
    const item = catalogue?.items.find(({ variantId }) => variantId === product);
    return { locale, walk, listening, item };
  },
  head: ({ loaderData }) => {
    if (!loaderData) return {};
    const { title, intro } = audioWalks[loaderData.walk];
    return {
      meta: [
        {
          title: `${title[loaderData.locale]} | ${audioMessages[loaderData.locale].audioWalks} | Weekend Walks`,
        },
        { name: "description", content: intro[loaderData.locale] },
      ],
    };
  },
  component: AudioWalk,
});

function AudioWalk() {
  const { locale, walk, listening, item } = Route.useLoaderData();
  const router = useRouter();
  const t = audioMessages[locale];
  const { title, intro, stops } = audioWalks[walk];
  const { visitor, unlocked, visited } = listening;

  // The listener may have ticked off a stop on another phone, or signed out in another tab.
  useEffect(() => {
    const refresh = () => {
      if (document.visibilityState === "visible") router.invalidate().catch(reportError);
    };
    document.addEventListener("visibilitychange", refresh);
    return () => document.removeEventListener("visibilitychange", refresh);
  }, [router]);

  return (
    <>
      <SiteHeader locale={locale}>
        <LanguageLinks locale={locale} />
      </SiteHeader>
      <main>
        <header className="bg-foam">
          <div className="page pt-10 pb-14 sm:pt-16 sm:pb-20">
            <h1 className="display">{title[locale]}</h1>
            <p className="mt-6 max-w-[38rem] text-xl leading-relaxed">{intro[locale]}</p>
          </div>
        </header>
        <div className="page grid gap-x-24 gap-y-14 py-14 sm:py-20 lg:grid-cols-[minmax(0,1fr)_22rem]">
          <ListeningTrail key={`${locale}/${walk}`} walk={walk} locale={locale} {...listening} />
          <aside id="unlock" className="lg:sticky lg:top-10 lg:self-start">
            {unlocked ? (
              <div>
                <h2 className="text-3xl!">{t.journal}</h2>
                <output className="mt-4 block text-xl font-bold tracking-tight">
                  {t.journalProgress(visited.length, stops.length)}
                </output>
                <p className="mt-2 leading-relaxed">{t.journalHint}</p>
                {visitor && <p className="mt-6">{t.signedInAs(visitor.email)}</p>}
              </div>
            ) : (
              <WalkOffers
                key={visitor?.id}
                walk={walk}
                item={item}
                visitor={visitor}
                locale={locale}
              />
            )}
            {walk === "harbour-loop" && (
              <p className="border-ink/15 mt-7 border-t pt-6">
                <Link to="/$locale/shop" params={{ locale }} className="link">
                  {t.preferPaper}
                </Link>
              </p>
            )}
          </aside>
        </div>
      </main>
    </>
  );
}
