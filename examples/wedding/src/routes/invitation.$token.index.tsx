import { createFileRoute, Link } from "@tanstack/react-router";
import { startTransition, useRef, useState } from "react";
import { z } from "zod";

import { openInvitation } from "../calls";
import { AnswerForm } from "../components/answer-form";
import { AnswersOf } from "../components/answers";
import { Garland, Marigold, Ridge } from "../components/art";
import { PlanOf } from "../components/plan";
import { languages } from "../wedding";
import { words } from "../words";

export const Route = createFileRoute("/invitation/$token/")({
  validateSearch: z.object({ language: z.enum(languages).optional().catch(undefined) }),
  loaderDeps: ({ search }) => search,
  loader: ({ params, deps }) =>
    openInvitation({ data: { token: params.token, language: deps.language } }),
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
    <main>
      <header className="bg-sun relative pb-28 sm:pb-40">
        <Garland />
        <div className="relative mx-auto max-w-3xl px-5 pt-28 sm:pt-32">
          <p className="flex justify-between gap-4 py-2">
            <Link to="/$language" params={{ language }}>
              {say.names}
            </Link>
            <Link
              to="/invitation/$token"
              params={{ token }}
              search={{ language: language === "en" ? "pl" : "en" }}
            >
              {say.switchTo}
            </Link>
          </p>
          <h1 className="mt-6 text-5xl sm:text-7xl">{say.dear(name)}</h1>
          {mayAnswer && <p className="mt-5 max-w-[45ch] text-xl">{say.hello}</p>}
          {mayAddPhotos && (
            <Link
              to="/invitation/$token/photos"
              params={{ token }}
              search={{ language }}
              className="bg-plum font-display hover:bg-dusk mt-7 inline-block rounded-2xl px-6 py-4 text-xl text-white no-underline"
            >
              {say.photosOpen}
            </Link>
          )}
        </div>
      </header>

      <section ref={section} tabIndex={-1} className="relative bg-white pt-6 pb-32 sm:pb-44">
        <div className="text-white">
          <Ridge outline="low" />
        </div>
        <div className="mx-auto max-w-3xl px-5">
          {mayAnswer && step === "form" ? (
            <>
              <p className="mb-8 text-xl">{say.until(replyUntil)}</p>
              <AnswerForm
                key={language}
                invitation={invitation}
                token={token}
                onSaved={() => show("thanks")}
              />
            </>
          ) : (
            <>
              {mayAnswer && step === "thanks" && (
                <output className="mb-10 flex items-center gap-4 sm:gap-6">
                  <Marigold className="size-16 shrink-0 sm:size-24" />
                  <div>
                    <p className="font-display text-2xl sm:text-3xl">{say.saved}</p>
                    <p className="mt-1">{say.savedMore}</p>
                  </div>
                </output>
              )}
              <h2 className="mb-4 text-4xl">{say.yourAnswers}</h2>
              <p className="mb-8 max-w-[55ch] text-xl">
                {mayAnswer ? say.until(replyUntil) : say.closed(meeraPhone)}
              </p>
              <AnswersOf invitation={invitation} />
              {mayAnswer && (
                <button
                  onClick={() => show("form")}
                  className="border-plum font-display hover:bg-sun cursor-pointer rounded-2xl border-2 px-6 py-3 text-xl"
                >
                  {say.change}
                </button>
              )}
            </>
          )}
        </div>
      </section>
      <PlanOf plan={invitation} language={language} />
    </main>
  );
}
