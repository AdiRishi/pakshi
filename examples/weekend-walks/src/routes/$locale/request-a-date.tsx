import { createFileRoute } from "@tanstack/react-router";
import { useState } from "react";

import { bookingMessages } from "../../booking-messages";
import { type DateRequest, RequestForm } from "../../components/request-form";
import { VisitorPage } from "../../components/visitor-page";
import { isLocale } from "../../locale";

export const Route = createFileRoute("/$locale/request-a-date")({
  head: ({ params: { locale } }) => ({
    meta: [
      ...(isLocale(locale) ? [{ title: `${bookingMessages[locale].title} | Weekend Walks` }] : []),
      { name: "robots", content: "noindex" },
    ],
  }),
  component: RequestADate,
});

function RequestADate() {
  const { locale } = Route.useRouteContext();
  const t = bookingMessages[locale];
  // Lives above the sign-in step, so a visitor whose session ends keeps their dates.
  const [request, setRequest] = useState<DateRequest | null>(null);
  return (
    <VisitorPage
      locale={locale}
      path="/$locale/request-a-date"
      title={t.title}
      signInTitle={t.title}
      signInIntro={t.signInIntro}
    >
      {({ visitor, heading, onSessionEnded }) => (
        <>
          <div className="bg-foam">
            <div className="page pt-8 pb-12 sm:pt-16 sm:pb-16">
              <h1 ref={heading} tabIndex={-1} className="display outline-none">
                {t.title}
              </h1>
              <p className="mt-6 max-w-[38rem] text-xl leading-relaxed">{t.intro}</p>
            </div>
          </div>
          <RequestForm
            visitorId={visitor.id}
            locale={locale}
            stored={request}
            onChange={setRequest}
            onSessionEnded={onSessionEnded}
          />
        </>
      )}
    </VisitorPage>
  );
}
