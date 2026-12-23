import { createFileRoute, useRouter } from "@tanstack/react-router";
import { useState } from "react";
import { z } from "zod";

import { BookingForm, newDraft } from "../components/booking-form";
import { Unavailable } from "../components/notice";
import { SignIn } from "../components/sign-in";
import { SiteHeader } from "../components/site-header";
import { dayKey, dropOffDays } from "../days";
import { shop } from "../shop";
import { getRider, listServices } from "../site.functions";

export const Route = createFileRoute("/book")({
  validateSearch: z.object({ service: z.string().optional().catch(undefined) }),
  loader: async () => {
    const [rider, services] = await Promise.all([getRider(), listServices()]);
    return { rider, services, days: dropOffDays(dayKey(new Date())) };
  },
  head: () => ({ meta: [{ title: `Book a repair | ${shop.name}` }] }),
  component: Book,
  errorComponent: Unavailable,
});

function Book() {
  const { rider, services, days } = Route.useLoaderData();
  const { service } = Route.useSearch();
  const router = useRouter();
  const navigate = Route.useNavigate();
  // Lives above the sign-in step, so a rider whose session ends keeps their answers.
  const [stored, setDraft] = useState(() => newDraft(rider?.id ?? "", service));
  const draft = rider && stored.riderId !== rider.id ? newDraft(rider.id, service) : stored;

  return (
    <>
      <SiteHeader />
      <main className="page split pt-10 pb-24 sm:pt-20">
        <div>
          <h1 className="heading">Book a repair</h1>
          <p className="mt-6 max-w-[28rem] text-lg leading-relaxed">
            {rider
              ? "Tell us about your bike and pick a day. We look it over when it arrives, then give you an estimate."
              : "Sign in with your email first, so that only you can see your repairs and estimates."}
          </p>
        </div>
        <div className="max-w-[38rem]">
          {services.length === 0 ? (
            <p className="text-lg">
              We are not taking bookings online right now. Call us on{" "}
              <a href={`tel:${shop.phone.replaceAll(" ", "")}`} className="link">
                {shop.phone}
              </a>
              .
            </p>
          ) : rider ? (
            <BookingForm
              services={services}
              days={days}
              draft={draft}
              onChange={setDraft}
              onBooked={() => navigate({ to: "/repairs" })}
              onSessionEnded={() => router.invalidate()}
            />
          ) : (
            <SignIn onSignedIn={() => router.invalidate()} />
          )}
        </div>
      </main>
    </>
  );
}
