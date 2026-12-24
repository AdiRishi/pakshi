import { useRouter } from "@tanstack/react-router";
import { useState } from "react";

import { audioMessages } from "../audio-messages";
import { type WalkId, audioWalks } from "../audio-walks";
import type { Listening } from "../listening";
import type { Locale } from "../locale";
import { formatMoney } from "../money";
import { offers } from "../offers";
import type { CatalogueItem } from "../shop";
import { usePass } from "../use-purchase";
import { TextButton } from "./account-fields";
import { BasketButton } from "./basket-button";
import { BuyButton } from "./buy-button";
import { ReportProblem } from "./report-problem";
import { SignInStep } from "./sign-in-step";

interface WalkOffersProps {
  walk: WalkId;
  /** The shop's recording of this walk, if it is on sale. */
  item: CatalogueItem | undefined;
  visitor: Listening["visitor"];
  locale: Locale;
}

export function WalkOffers({ walk, item, visitor, locale }: WalkOffersProps) {
  const t = audioMessages[locale];
  const router = useRouter();
  const [signingIn, setSigningIn] = useState<"buy" | "listen" | null>(null);
  const { status, buy } = usePass(locale, () => {
    setSigningIn("buy");
    router.invalidate().catch(reportError);
  });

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

  return (
    <div>
      <h2 className="text-3xl!">{t.unlockWalk}</h2>
      {item && (
        <div className="mt-6">
          <h3 className="text-xl font-bold tracking-tight">{t.buyWalk}</h3>
          <p className="mt-1 mb-4 leading-relaxed">{t.buyWalkHint}</p>
          <BasketButton item={item} locale={locale} />
        </div>
      )}
      {!item && audioWalks[walk].product && <p className="mt-6 leading-relaxed">{t.notOnSale}</p>}
      <div className={item ? "border-ink/15 mt-7 border-t pt-7" : "mt-6"}>
        <h3 className="text-xl font-bold tracking-tight">{t.pass}</h3>
        <p className="mt-1 mb-4 leading-relaxed">{t.passHint}</p>
        <BuyButton
          quiet={item !== undefined}
          status={status}
          locale={locale}
          onBuy={() => (visitor ? buy({ visitorId: visitor.id }) : setSigningIn("buy"))}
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
