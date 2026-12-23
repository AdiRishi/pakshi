import type { Pass } from "@pakshi/subscriptions";
import { Link } from "@tanstack/react-router";
import { useEffect, useEffectEvent, useState } from "react";

import { audioMessages } from "../audio-messages";
import { audioWalks } from "../audio-walks";
import type { Visitor } from "../auth";
import { dayKey, formatDay } from "../dates";
import { type Library, getLibrary, stopRenewing } from "../listening";
import type { Locale } from "../locale";
import { formatMoney } from "../money";
import { offers } from "../offers";
import { useOffer } from "../use-purchase";
import { QuietButton, TextButton, quietButtonClass } from "./account-fields";
import { BuyButton } from "./buy-button";

interface MyAudioWalksProps {
  visitor: Visitor;
  locale: Locale;
  onSessionEnded: () => void;
}

export function MyAudioWalks({ visitor, locale, onSessionEnded }: MyAudioWalksProps) {
  const t = audioMessages[locale];
  const [library, setLibrary] = useState<Library | null>(null);
  const [failed, setFailed] = useState(false);
  const [tries, setTries] = useState(0);
  const endSession = useEffectEvent(onSessionEnded);

  useEffect(() => {
    let current = true;
    getLibrary()
      .then((found) => {
        if (!current) return;
        if (!found.visitor) return endSession();
        setFailed(false);
        setLibrary(found);
      })
      .catch(() => current && setFailed(true));
    return () => {
      current = false;
    };
  }, [visitor, tries]);

  return (
    <section
      aria-labelledby="audio-walks"
      className="page grid gap-x-16 gap-y-10 pt-14 sm:pt-20 lg:grid-cols-[minmax(0,1fr)_minmax(0,38rem)]"
    >
      <div>
        <h2 id="audio-walks">{t.myWalks}</h2>
        <p className="mt-4 mb-6 max-w-[26rem] text-lg leading-relaxed">{t.myWalksIntro}</p>
        <Link
          to="/$locale/audio"
          params={{ locale }}
          className={`inline-block ${quietButtonClass}`}
        >
          {t.browse}
        </Link>
      </div>
      {library ? (
        <div>
          {library.unlocked.length === 0 && <p className="text-lg">{t.noWalks}</p>}
          <ul className="grid gap-4">
            {library.unlocked.map((walk) => (
              <li key={walk} className="text-2xl font-bold tracking-[-0.03em]">
                <Link to="/$locale/audio/$walk" params={{ locale, walk }} className="link">
                  {audioWalks[walk].title[locale]}
                </Link>
              </li>
            ))}
          </ul>
          {library.passes.map((pass) => (
            <PassItem
              key={pass.agreementId}
              pass={pass}
              visitor={visitor}
              locale={locale}
              onEnded={() => setTries(tries + 1)}
              onSessionEnded={onSessionEnded}
            />
          ))}
        </div>
      ) : failed ? (
        <div>
          <p role="alert" className="text-lg leading-relaxed">
            {t.walksUnavailable}
          </p>
          <QuietButton className="mt-6" onClick={() => setTries(tries + 1)}>
            {t.tryAgain}
          </QuietButton>
        </div>
      ) : (
        <output className="late block text-lg">{t.loadingWalks}</output>
      )}
    </section>
  );
}

interface PassItemProps extends MyAudioWalksProps {
  pass: Pass;
  onEnded: () => void;
}

function PassItem({ pass, visitor, locale, onEnded, onSessionEnded }: PassItemProps) {
  const t = audioMessages[locale];
  const { status, buy } = useOffer(locale, onSessionEnded);
  const [ending, setEnding] = useState<"idle" | "asking" | "pending" | "failed">("idle");
  const { agreementId, renews } = pass;
  const day = (at: number) => formatDay(dayKey(new Date(at)), locale, { dateStyle: "long" });
  const until = day(pass.endsAt);

  function end() {
    if (ending === "pending") return;
    setEnding("pending");
    stopRenewing({ data: { agreementId } })
      .then((ended) => {
        setEnding(ended ? "idle" : "failed");
        if (ended) onEnded();
      })
      .catch(() => setEnding("failed"));
  }

  return (
    <div className="border-ink/15 mt-8 border-t pt-8">
      <h3 className="text-2xl leading-snug font-bold tracking-[-0.03em]">{t.pass}</h3>
      <p className="mt-2 max-w-[34rem] leading-relaxed">
        {pass.status === "scheduled" && `${t.passFrom(day(pass.startsAt))} `}
        {renews ? t.passUntil(until) : t.passEnds(until)}
      </p>
      {renews && ending === "idle" && (
        <div className="mt-5 flex flex-wrap items-start gap-x-6 gap-y-2">
          <div>
            <BuyButton
              quiet
              status={status}
              locale={locale}
              onBuy={() => buy({ offer: "library-monthly", visitorId: visitor.id, agreementId })}
            >
              {t.renewFor(formatMoney(offers["library-monthly"].amount, locale))}
            </BuyButton>
          </div>
          <TextButton pending={status === "pending"} onClick={() => setEnding("asking")}>
            {t.endPass}
          </TextButton>
        </div>
      )}
      {renews && ending !== "idle" && (
        <div className="mt-5 max-w-[34rem]">
          <p className="font-medium">{t.endPassCheck(until)}</p>
          {ending === "failed" && (
            <p role="alert" className="mt-3 font-medium text-red-800">
              {t.endPassFailed}
            </p>
          )}
          <div className="mt-4 flex flex-wrap gap-3">
            <QuietButton aria-disabled={ending === "pending"} onClick={end}>
              {ending === "pending" ? t.endingPass : t.confirmEnd}
            </QuietButton>
            <TextButton pending={ending === "pending"} onClick={() => setEnding("idle")}>
              {t.keepPass}
            </TextButton>
          </div>
        </div>
      )}
    </div>
  );
}
