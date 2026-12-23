import { Link } from "@tanstack/react-router";
import { useEffect, useEffectEvent, useRef, useState } from "react";

import type { Visitor } from "../auth";
import { bookingMessages } from "../booking-messages";
import { dayKey, formatDay } from "../dates";
import type { Locale } from "../locale";
import { messages } from "../messages";
import { type Booking, type BookingPage, listBookings } from "../my-bookings";
import { QuietButton, quietButtonClass } from "./account-fields";
import { DateTile } from "./date-tile";

interface MyBookingsProps {
  visitor: Visitor;
  locale: Locale;
  onSessionEnded: () => void;
}

export function MyBookings({ visitor, locale, onSessionEnded }: MyBookingsProps) {
  const t = bookingMessages[locale];
  const [page, setPage] = useState<BookingPage | null>(null);
  const [failed, setFailed] = useState(false);
  const [tries, setTries] = useState(0);
  const [more, setMore] = useState<"idle" | "pending" | "failed">("idle");
  const list = useRef<HTMLUListElement>(null);
  const firstNew = useRef<number | null>(null);

  const endSession = useEffectEvent(onSessionEnded);

  // The page passes a new visitor each time it rechecks the session, so a date
  // confirmed in the meantime appears when the visitor returns to the tab.
  useEffect(() => {
    let current = true;
    listBookings()
      .then((found) => {
        if (!current) return;
        if (!found) return endSession();
        setPage(found);
        setMore("idle");
      })
      .catch(() => current && setFailed(true));
    return () => {
      current = false;
    };
  }, [visitor, tries]);

  useEffect(() => {
    if (firstNew.current === null) return;
    list.current?.children[firstNew.current]?.querySelector("h3")?.focus();
    firstNew.current = null;
  }, [page]);

  function showMore({ items, nextCursor }: BookingPage) {
    if (!nextCursor || more === "pending") return;
    setMore("pending");
    listBookings(nextCursor)
      .then((found) => {
        if (!found) return onSessionEnded();
        // The list may have started again from the newest request meanwhile.
        setPage((shown) => {
          if (shown?.nextCursor !== nextCursor) return shown;
          return { ...found, items: [...shown.items, ...found.items] };
        });
        firstNew.current = items.length;
        setMore("idle");
      })
      .catch(() => setMore("failed"));
  }

  return (
    <section
      aria-labelledby="bookings"
      className="page grid gap-x-16 gap-y-10 pt-14 sm:pt-20 lg:grid-cols-[minmax(0,1fr)_minmax(0,38rem)]"
    >
      <div>
        <h2 id="bookings">{t.myBookings}</h2>
        <p className="mt-4 mb-6 max-w-[26rem] text-lg leading-relaxed">{t.myBookingsIntro}</p>
        <Link
          to="/$locale/request-a-date"
          params={{ locale }}
          className={`inline-block ${quietButtonClass}`}
        >
          {t.title}
        </Link>
      </div>
      {page ? (
        <div>
          {page.items.length === 0 ? (
            <p className="text-lg">{t.none}</p>
          ) : (
            <ul ref={list}>
              {page.items.map((booking) => (
                <BookingItem key={booking.id} booking={booking} locale={locale} />
              ))}
            </ul>
          )}
          {page.nextCursor && (
            <div className="border-ink/15 border-t pt-8">
              {more === "failed" && (
                <p role="alert" className="mb-4 font-medium text-red-800">
                  {t.unavailable}
                </p>
              )}
              <QuietButton aria-disabled={more === "pending"} onClick={() => showMore(page)}>
                {more === "pending" ? t.loadingMore : t.more}
              </QuietButton>
            </div>
          )}
        </div>
      ) : failed ? (
        <div>
          <p role="alert" className="text-lg leading-relaxed">
            {t.unavailable}
          </p>
          <QuietButton
            className="mt-6"
            onClick={() => {
              setFailed(false);
              setTries(tries + 1);
            }}
          >
            {messages[locale].retry}
          </QuietButton>
        </div>
      ) : (
        <output className="late block text-lg">{t.loading}</output>
      )}
    </section>
  );
}

function BookingItem({ booking, locale }: { booking: Booking; locale: Locale }) {
  const t = bookingMessages[locale];
  const { createdAt, places, requestedDates, confirmedDate } = booking;
  const longDate = { day: "numeric", month: "long", year: "numeric" } as const;
  return (
    <li className="border-ink/15 border-t py-8 first:border-t-0 first:pt-0">
      <h3 tabIndex={-1} className="text-2xl leading-snug font-bold tracking-[-0.03em] outline-none">
        {confirmedDate
          ? t.confirmed(formatDay(confirmedDate, locale, { weekday: "long", ...longDate }))
          : t.pending}
      </h3>
      <p className="mt-1 flex flex-wrap gap-x-5 text-slate-700">
        <span>{t.people(places)}</span>
        <span>{t.requestedOn(formatDay(dayKey(new Date(createdAt)), locale, longDate))}</span>
      </p>
      <ul className="mt-5 flex flex-wrap gap-3">
        {(confirmedDate ? [confirmedDate] : requestedDates).map((day) => (
          <li key={day}>
            <DateTile day={day} locale={locale} confirmed={day === confirmedDate} />
          </li>
        ))}
      </ul>
    </li>
  );
}
