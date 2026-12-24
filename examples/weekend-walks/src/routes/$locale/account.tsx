import { createFileRoute } from "@tanstack/react-router";

import { accountMessages } from "../../account-messages";
import { SecuritySettings, SignedIn } from "../../components/account";
import { MyAudioWalks } from "../../components/my-audio-walks";
import { MyBookings } from "../../components/my-bookings";
import { VisitorPage } from "../../components/visitor-page";
import { isLocale } from "../../locale";
import { messages } from "../../messages";

export const Route = createFileRoute("/$locale/account")({
  head: ({ params: { locale } }) => ({
    meta: [
      ...(isLocale(locale) ? [{ title: `${messages[locale].yourAccount} | Weekend Walks` }] : []),
      { name: "robots", content: "noindex" },
    ],
  }),
  component: Account,
});

function Account() {
  const { locale } = Route.useRouteContext();
  const t = messages[locale];
  return (
    <VisitorPage
      locale={locale}
      title={t.yourAccount}
      signInTitle={t.signIn}
      signInIntro={accountMessages[locale].signInIntro}
    >
      {({ visitor, heading, onSignedOut, onSessionEnded, onDeleted }) => (
        <>
          <div className="bg-foam">
            <div className="page pt-8 pb-12 sm:pt-16 sm:pb-16">
              <h1 ref={heading} tabIndex={-1} className="display outline-none">
                {t.yourAccount}
              </h1>
              <SignedIn visitor={visitor} locale={locale} onSignedOut={onSignedOut} />
            </div>
          </div>
          <MyBookings visitor={visitor} locale={locale} onSessionEnded={onSessionEnded} />
          <MyAudioWalks visitor={visitor} locale={locale} onSessionEnded={onSessionEnded} />
          <SecuritySettings
            visitor={visitor}
            locale={locale}
            onSignedOut={onSessionEnded}
            onDeleted={onDeleted}
          />
        </>
      )}
    </VisitorPage>
  );
}
