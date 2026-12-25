import { createFileRoute, Link, notFound } from "@tanstack/react-router";
import { seoHead } from "pakshi/react";

import { openFront } from "../calls";
import { Garland, Scene } from "../components/art";
import { PlanOf } from "../components/plan";
import { languages } from "../wedding";
import { words } from "../words";

export const Route = createFileRoute("/$language")({
  loader({ params }) {
    const language = languages.find((known) => known === params.language);
    if (!language) throw notFound();
    return openFront({ data: { language } });
  },
  head: ({ loaderData }) => seoHead(loaderData?.seo),
  component: Front,
});

function Front() {
  const { language, headline, welcome, meeraPhone, ...plan } = Route.useLoaderData();
  const say = words[language];
  return (
    <main>
      <header className="bg-sun relative overflow-hidden">
        <Garland />
        <Scene className="absolute inset-x-0 bottom-0 h-80 w-full overflow-visible sm:h-96 xl:h-[36rem]" />
        <div className="relative mx-auto max-w-6xl px-5 pt-26 pb-88 sm:pt-30 sm:pb-104 xl:pb-[max(13rem,12vw)]">
          <Link
            to="/$language"
            params={{ language: language === "en" ? "pl" : "en" }}
            className="inline-block py-2"
          >
            {say.switchTo}
          </Link>
          <h1 className="mt-3 max-w-[12ch] text-5xl sm:text-7xl xl:text-6xl 2xl:text-7xl">
            {headline}
          </h1>
          <p className="mt-6 max-w-[34ch] text-xl whitespace-pre-line xl:max-w-[27ch]">{welcome}</p>
        </div>
      </header>
      <section className="bg-loch pt-6 pb-32 text-white sm:pb-44">
        <div className="mx-auto max-w-6xl px-5 text-xl">
          <p className="max-w-[60ch]">{say.yourLink}</p>
          <p className="mt-2 max-w-[60ch]">{say.lostLink(meeraPhone)}</p>
        </div>
      </section>
      <PlanOf plan={plan} language={language} />
    </main>
  );
}
