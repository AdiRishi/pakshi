import { createFileRoute, Link, notFound } from "@tanstack/react-router";

import { openFront } from "../calls";
import { Art } from "../components/art";
import { PlanOf } from "../components/plan";
import { languages } from "../wedding";
import { words } from "../words";

export const Route = createFileRoute("/$language")({
  loader({ params }) {
    const language = languages.find((known) => known === params.language);
    if (!language) throw notFound();
    return openFront({ language });
  },
  component: Front,
});

function Front() {
  const { language, headline, welcome, meeraPhone, ...plan } = Route.useLoaderData();
  const say = words[language];
  return (
    <main className="overflow-x-clip">
      <header className="relative isolate">
        <div className="relative z-10 mx-auto max-w-7xl px-5 pt-5 text-center sm:px-8">
          <Link
            to="/$language"
            params={{ language: language === "en" ? "pl" : "en" }}
            className="block py-2 text-right"
          >
            {say.switchTo}
          </Link>
          <h1 className="mx-auto mt-6 max-w-[17ch] text-[clamp(3.1rem,5.6vw,6.5rem)] leading-[1.02] lg:mt-4 xl:max-w-[49vw]">
            {headline}
          </h1>
          <p className="mx-auto mt-6 max-w-[44ch] text-xl text-balance whitespace-pre-line">
            {welcome}
          </p>
        </div>
        <div className="relative mt-6 h-[122vw] sm:h-[78vw] lg:h-[46vw] xl:mt-[-8vw]">
          <Art
            of="glen"
            className="absolute bottom-0 left-1/2 h-auto w-[210%] -translate-x-1/2 sm:w-[130%] lg:w-full"
          />
          <Art
            of="hornbill"
            className="from-left absolute top-0 -left-[8vw] h-auto w-[66vw] sm:w-[46vw] lg:left-0 lg:w-[31vw] xl:top-[-7vw]"
          />
          <Art
            of="stork"
            className="from-right absolute -right-[12vw] bottom-0 h-auto w-[73vw] sm:-right-[4vw] sm:w-[47vw] lg:-right-[1vw] lg:w-[32vw]"
          />
        </div>
      </header>
      <section className="bg-fir relative pt-14 pb-6 text-center text-white lg:pt-20">
        <div className="mx-auto max-w-4xl px-5">
          <p className="font-display text-3xl leading-snug sm:text-4xl">{say.yourLink}</p>
          <p className="mx-auto mt-6 max-w-[52ch] text-xl text-balance">
            {say.lostLink(meeraPhone)}
          </p>
        </div>
      </section>
      <PlanOf plan={plan} language={language} />
    </main>
  );
}
