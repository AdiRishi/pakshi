import { useRouter } from "@tanstack/react-router";
import { useState } from "react";

import { audioMessages } from "../audio-messages";
import { type WalkId, audioWalks } from "../audio-walks";
import type { Listening } from "../listening";
import type { Locale } from "../locale";
import { formatMoney } from "../money";
import { type OfferId, offers } from "../offers";
import { useOffer } from "../use-purchase";
import { TextButton } from "./account-fields";
import { BuyButton } from "./buy-button";
import { ReportProblem } from "./report-problem";
import { SignInStep } from "./sign-in-step";

interface WalkOffersProps {
  walk: WalkId;
  visitor: Listening["visitor"];
  locale: Locale;
}

export function WalkOffers({ walk, visitor, locale }: WalkOffersProps) {
  const t = audioMessages[locale];
  const router = useRouter();
  const [signingIn, setSigningIn] = useState<"buy" | "listen" | null>(null);
  const [chosen, setChosen] = useState<OfferId | null>(null);
  const { status, buy } = useOffer(locale, () => {
    setSigningIn("buy");
    router.invalidate().catch(reportError);
  });
  const { offer } = audioWalks[walk];

  if (signingIn) {
    return (
      <SignInStep
        locale={locale}
        title={signingIn === "buy" ? t.signInToBuy : t.signInToListen}
        hint={t.signInHint}
        onSignedIn={() => {
          setSigningIn(null);
          router.invalidate().catch(reportError);
        }}
      >
        <TextButton pending={false} onClick={() => setSigningIn(null)}>
          {t.back}
        </TextButton>
      </SignInStep>
    );
  }

  function choose(id: OfferId) {
    if (!visitor) return setSigningIn("buy");
    setChosen(id);
    buy({ offer: id, visitorId: visitor.id });
  }

  const statusOf = (id: OfferId) => (chosen === id ? status : "idle");
  return (
    <div>
      <h2 className="text-3xl!">{t.unlockWalk}</h2>
      {offer && (
        <div className="mt-6">
          <h3 className="text-xl font-bold tracking-tight">{t.buyWalk}</h3>
          <p className="mt-1 mb-4 leading-relaxed">{t.buyWalkHint}</p>
          <BuyButton status={statusOf(offer)} locale={locale} onBuy={() => choose(offer)}>
            {t.buyFor(formatMoney(offers[offer].amount, locale))}
          </BuyButton>
        </div>
      )}
      <div className={offer ? "border-ink/15 mt-7 border-t pt-7" : "mt-6"}>
        <h3 className="text-xl font-bold tracking-tight">{t.pass}</h3>
        <p className="mt-1 mb-4 leading-relaxed">{t.passHint}</p>
        <BuyButton
          quiet={offer !== null}
          status={statusOf("library-monthly")}
          locale={locale}
          onBuy={() => choose("library-monthly")}
        >
          {t.passFor(formatMoney(offers["library-monthly"].amount, locale))}
        </BuyButton>
      </div>
      <p className="mt-6">
        {visitor ? (
          t.signedInAs(visitor.email)
        ) : (
          <>
            {t.alreadyBought}{" "}
            <button type="button" className="link font-bold" onClick={() => setSigningIn("listen")}>
              {t.signIn}
            </button>
          </>
        )}
      </p>
      {visitor && (
        <ReportProblem
          key={walk}
          walk={walk}
          locale={locale}
          onSignedOut={() => setSigningIn("listen")}
        />
      )}
    </div>
  );
}
