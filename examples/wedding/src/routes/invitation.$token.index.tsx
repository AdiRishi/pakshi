import { createFileRoute, Link } from "@tanstack/react-router";
import { startTransition, useRef, useState } from "react";
import { z } from "zod";

import { openInvitation } from "../calls";
import { AnswerForm } from "../components/answer-form";
import { AnswersOf } from "../components/answers";
import { Art } from "../components/art";
import { PlanOf } from "../components/plan";
import { languages } from "../wedding";
import { words } from "../words";

export const Route = createFileRoute("/invitation/$token/")({
  validateSearch: z.object({ language: z.enum(languages).optional().catch(undefined) }),
  loaderDeps: ({ search }) => search,
  loader: ({ params, deps }) => openInvitation({ token: params.token, language: deps.language }),
  head: ({ loaderData }) => ({
    meta: loaderData && [{ title: words[loaderData.language].names }],
  }),
  component: InvitationPage,
});

function InvitationPage() {
  const invitation = Route.useLoaderData();
  const { token } = Route.useParams();
  const { language, name, guests, parts, mayAnswer, mayAddPhotos, replyUntil, meeraPhone } =
    invitation;
  const say = words[language];
  const answered = guests.every((guest) => parts.every((part) => guest[part]));
  const [step, setStep] = useState<"answers" | "form" | "thanks">(answered ? "answers" : "form");
  const section = useRef<HTMLElement>(null);

  // The form is several screens long, and the button at its end leads back to the start.
  function show(next: typeof step) {
    // The router shows new answers in a transition, and the thanks must not come before them.
    startTransition(() => setStep(next));
    section.current?.focus({ preventScroll: true });
    section.current?.scrollIntoView();
  }

  return (
    <main className="overflow-x-clip">
      <header className="relative isolate flex flex-col lg:min-h-[38vw]">
        <p className="relative z-10 flex w-full justify-between gap-4 px-5 pt-5 sm:px-8">
          <Link to="/$language" params={{ language }} className="py-2">
            {say.names}
          </Link>
          <Link
            to="/invitation/$token"
            params={{ token }}
            search={{ language: language === "en" ? "pl" : "en" }}
            className="py-2"
          >
            {say.switchTo}
          </Link>
        </p>
        <div className="relative h-[76vw] sm:h-[56vw] lg:absolute lg:inset-0 lg:h-auto lg:overflow-hidden">
          <Art
            of="hornbill"
            className="from-left absolute top-0 -left-[14vw] h-auto w-[64vw] sm:w-[48vw] lg:top-[2vw] lg:-left-[3vw] lg:w-[33vw]"
          />
          <Art
            of="stork"
            className="from-right absolute -right-[15vw] bottom-0 h-auto w-[62vw] sm:w-[45vw] lg:-right-[2vw] lg:w-[33vw]"
          />
        </div>
        <div className="cut-edge bg-petal z-10 mx-auto w-full px-5 pt-8 pb-20 text-center lg:my-auto lg:max-w-[42vw] lg:bg-transparent lg:px-0 lg:pt-4 lg:pb-24 lg:before:hidden">
          <h1 className="text-6xl leading-[1.02] wrap-break-word sm:text-7xl xl:text-8xl">
            {say.dear(name)}
          </h1>
          {mayAnswer && (
            <p className="mx-auto mt-5 max-w-[36ch] text-xl text-balance">{say.hello}</p>
          )}
          {mayAddPhotos && (
            <Link
              to="/invitation/$token/photos"
              params={{ token }}
              search={{ language }}
              className="bg-wine font-display hover:bg-fir mt-8 inline-block rounded-full px-8 py-4 text-xl text-white no-underline"
            >
              {say.photosOpen}
            </Link>
          )}
        </div>
      </header>

      <section
        ref={section}
        tabIndex={-1}
        className="cut-edge scroll-mt-6 bg-white pt-16 pb-28 outline-none lg:pt-24 lg:pb-36"
      >
        <div className="mx-auto max-w-6xl px-5 sm:px-8">
          {mayAnswer && step === "form" ? (
            <>
              <p className="font-display mb-12 text-3xl">{say.until(replyUntil)}</p>
              <AnswerForm
                key={`${token}:${language}`}
                invitation={invitation}
                token={token}
                onSaved={() => show("thanks")}
              />
            </>
          ) : (
            <>
              {mayAnswer && step === "thanks" && (
                <output className="bg-sun mb-16 flex flex-wrap items-end gap-x-8 gap-y-4 rounded-sm px-6 pt-6 sm:px-10">
                  <div className="flex-[1_1_18rem] self-center pb-2 sm:pb-6">
                    <p className="font-display text-3xl sm:text-4xl">{say.saved}</p>
                    <p className="mt-2 text-xl">{say.savedMore}</p>
                  </div>
                  <span className="-mr-6 ml-auto flex sm:-mr-10">
                    <Art of="hornbill" className="h-36 w-auto sm:h-44" />
                    <Art of="stork" className="-ml-4 h-36 w-auto sm:h-44" />
                  </span>
                </output>
              )}
              <h2 className="text-5xl sm:text-6xl">{say.yourAnswers}</h2>
              <p className="mt-4 mb-10 max-w-[55ch] text-xl">
                {mayAnswer ? say.until(replyUntil) : say.closed(meeraPhone)}
              </p>
              <AnswersOf invitation={invitation} />
              {mayAnswer && (
                <button
                  onClick={() => show("form")}
                  className="bg-wine font-display hover:bg-fir mt-10 cursor-pointer rounded-full px-8 py-4 text-2xl text-white"
                >
                  {say.change}
                </button>
              )}
            </>
          )}
        </div>
      </section>
      <PlanOf plan={invitation} language={language} />
      <Art
        later
        of="glen"
        className="relative left-1/2 h-auto w-[210%] -translate-x-1/2 sm:w-[130%] lg:w-full"
      />
    </main>
  );
}
