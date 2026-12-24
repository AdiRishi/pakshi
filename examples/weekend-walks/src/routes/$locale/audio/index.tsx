import { Link, createFileRoute } from "@tanstack/react-router";

import { audioMessages } from "../../../audio-messages";
import { audioWalks, walkIds } from "../../../audio-walks";
import { LanguageLinks } from "../../../components/language-links";
import { SiteHeader } from "../../../components/site-header";
import { getLibrary } from "../../../listening";
import { formatMoney } from "../../../money";
import { getCatalogue } from "../../../shop";

export const Route = createFileRoute("/$locale/audio/")({
  loader: async ({ context: { locale } }) => {
    const [library, catalogue] = await Promise.all([getLibrary(), getCatalogue()]);
    return { locale, library, catalogue };
  },
  head: ({ loaderData }) => {
    if (!loaderData) return {};
    const t = audioMessages[loaderData.locale];
    return {
      meta: [
        { title: `${t.audioWalks} | Weekend Walks` },
        { name: "description", content: t.metaDescription },
      ],
    };
  },
  component: AudioWalks,
});

function AudioWalks() {
  const { locale, library, catalogue } = Route.useLoaderData();
  const t = audioMessages[locale];
  return (
    <>
      <SiteHeader locale={locale}>
        <LanguageLinks locale={locale} />
      </SiteHeader>
      <main>
        <header className="bg-foam">
          <div className="page pt-10 pb-14 sm:pt-16 sm:pb-20">
            <h1 className="display">{t.audioWalks}</h1>
            <p className="mt-6 max-w-[38rem] text-xl leading-relaxed">{t.intro}</p>
          </div>
        </header>
        <div className="page py-14 sm:py-20">
          <ul>
            {walkIds.map((id) => {
              const { title, product, stops } = audioWalks[id];
              const item = catalogue?.items.find(({ variantId }) => variantId === product);
              const unlocked = library.unlocked.includes(id);
              return (
                <li
                  key={id}
                  className="border-ink/15 grid gap-x-16 gap-y-5 border-b pb-12 not-first:pt-12 lg:grid-cols-[minmax(0,1fr)_20rem]"
                >
                  <div>
                    <h2 className="text-[clamp(2.25rem,6vw,4rem)]!">
                      <Link
                        to="/$locale/audio/$walk"
                        params={{ locale, walk: id }}
                        className="link"
                      >
                        {title[locale]}
                      </Link>
                    </h2>
                    <ol className="stop-names mt-6">
                      {stops.map((stop) => (
                        <li key={stop.id}>{stop.title[locale]}</li>
                      ))}
                    </ol>
                  </div>
                  <div className="lg:self-end">
                    <p className="font-medium">
                      {unlocked
                        ? t.unlocked
                        : item
                          ? t.firstStopFree(formatMoney(item.unitPrice, locale))
                          : product
                            ? t.notOnSale
                            : t.passOnly}
                    </p>
                    <Link
                      to="/$locale/audio/$walk"
                      params={{ locale, walk: id }}
                      className="bg-ocean hover:bg-ink mt-3 block rounded-lg px-5 py-4 text-center font-bold text-white"
                    >
                      {unlocked ? t.carryOn : t.hearFirst}
                    </Link>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      </main>
    </>
  );
}
