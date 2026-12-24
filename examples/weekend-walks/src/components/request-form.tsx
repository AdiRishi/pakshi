import { Link, useHydrated } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";

import { bookingMessages } from "../booking-messages";
import { addDays, dayKey, formatDay } from "../dates";
import type { Locale } from "../locale";
import { messages } from "../messages";
import { type BookingAttempt, maxDates, maxPlaces, requestBooking } from "../my-bookings";
import { quietButtonClass } from "./account-fields";
import { Button } from "./button";
import { DatePicker } from "./date-picker";
import { DateTile } from "./date-tile";

type Problem = "placesInvalid" | "datesMissing" | "datesPast";

export interface DateRequest {
  /** Another visitor who signs in on this page starts again. */
  visitorId: string;
  places: string;
  dates: readonly string[];
  problems: readonly Problem[];
  submission:
    | { status: "idle" | "invalid" | "conflict" | "received" }
    | { status: "sending" | "retry" | "limited"; attempt: BookingAttempt };
}

interface RequestFormProps {
  visitorId: string;
  locale: Locale;
  stored: DateRequest | null;
  onChange: (request: DateRequest) => void;
  onSessionEnded: () => void;
}

export function RequestForm({
  visitorId,
  locale,
  stored,
  onChange,
  onSessionEnded,
}: RequestFormProps) {
  const t = bookingMessages[locale];
  const request: DateRequest =
    stored?.visitorId === visitorId
      ? stored
      : { visitorId, places: "", dates: [], problems: [], submission: { status: "idle" } };
  const { places, dates, problems, submission } = request;
  const hydrated = useHydrated();
  const [today, setToday] = useState(() => dayKey(new Date()));

  const form = useRef<HTMLFormElement>(null);
  const notice = useRef<HTMLDivElement>(null);
  const count = useRef<HTMLOutputElement>(null);
  const nextFocus = useRef<"notice" | "problem" | null>(null);
  useEffect(() => {
    const target = nextFocus.current;
    nextFocus.current = null;
    if (target === "notice") notice.current?.focus();
    if (target === "problem") {
      form.current
        ?.querySelector<HTMLElement>('[aria-invalid="true"], [data-invalid] button[tabindex="0"]')
        ?.focus();
    }
  });

  const seeBookings = (
    <Link to="/$locale/account" params={{ locale }} className={quietButtonClass}>
      {t.seeBookings}
    </Link>
  );

  if (submission.status === "received") {
    return (
      <div className="page py-14 sm:py-20">
        <div ref={notice} tabIndex={-1} className="outline-none">
          <h2>{t.received}</h2>
          <p className="mt-4 max-w-[34rem] text-lg leading-relaxed">{t.receivedHint}</p>
        </div>
        <ul className="mt-8 mb-10 flex flex-wrap gap-3">
          {dates.map((day) => (
            <li key={day}>
              <DateTile day={day} locale={locale} />
            </li>
          ))}
        </ul>
        {seeBookings}
      </div>
    );
  }

  const sending = submission.status === "sending";
  // The first try may have been saved, so another one has to keep its key.
  const retry = submission.status === "retry" || submission.status === "limited";
  const conflict = submission.status === "conflict";

  function send(attempt: BookingAttempt) {
    const settle = (settled: DateRequest["submission"]) =>
      onChange({ ...request, problems: [], submission: settled });
    settle({ status: "sending", attempt });
    requestBooking(attempt)
      .then((status) => {
        if (status === "signed-out") {
          settle(retry ? { status: "retry", attempt } : { status: "idle" });
          return onSessionEnded();
        }
        nextFocus.current = "notice";
        settle(status === "limited" ? { status, attempt } : { status });
      })
      .catch(() => {
        nextFocus.current = "notice";
        settle({ status: "retry", attempt });
      });
  }

  function submit() {
    if (submission.status === "sending" || conflict) return;
    if (submission.status === "retry" || submission.status === "limited")
      return send(submission.attempt);
    // The page may have been open since yesterday.
    const now = dayKey(new Date());
    setToday(now);
    const size = Number(places);
    const found: Problem[] = [];
    if (!Number.isInteger(size) || size < 1 || size > maxPlaces) found.push("placesInvalid");
    if (dates.length === 0) found.push("datesMissing");
    else if (dates.some((day) => day <= now)) found.push("datesPast");
    if (found.length > 0) {
      nextFocus.current = "problem";
      return onChange({ ...request, problems: found, submission: { status: "idle" } });
    }
    send({
      key: crypto.randomUUID(),
      expectedVisitorId: visitorId,
      places: size,
      requestedDates: dates,
    });
  }

  function choose(chosen: readonly string[]) {
    onChange({
      ...request,
      dates: chosen,
      problems: problems.filter((problem) => problem === "placesInvalid"),
    });
  }

  const placesProblem = problems.includes("placesInvalid");
  const datesProblem = problems.find((problem) => problem !== "placesInvalid");
  const locked = sending || retry || conflict;
  const { status } = submission;
  const warning = status === "idle" || status === "sending" ? undefined : status;
  return (
    <form
      ref={form}
      method="post"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
      className="page py-12 sm:py-20"
    >
      {warning && (
        <div
          ref={notice}
          tabIndex={-1}
          role="alert"
          className="mb-10 max-w-[38rem] rounded-lg bg-amber-100 p-4"
        >
          {t.notices[warning]}
        </div>
      )}
      <fieldset
        disabled={!hydrated || locked}
        className="grid min-w-0 gap-x-24 gap-y-10 lg:grid-cols-[22rem_minmax(0,1fr)]"
      >
        <div className="grid gap-3 lg:col-span-2">
          <label htmlFor="places" className="text-xl font-bold tracking-tight">
            {t.places}
          </label>
          <input
            id="places"
            name="places"
            type="number"
            inputMode="numeric"
            min={1}
            max={maxPlaces}
            step={1}
            required
            value={places}
            aria-invalid={placesProblem}
            aria-describedby={placesProblem ? "places-problem" : undefined}
            onChange={(event) =>
              onChange({
                ...request,
                places: event.target.value,
                problems: problems.filter((problem) => problem !== "placesInvalid"),
              })
            }
            className="max-w-32 text-lg tabular-nums"
          />
          {placesProblem && (
            <p id="places-problem" className="font-medium text-red-800">
              {t.placesInvalid}
            </p>
          )}
        </div>
        <fieldset
          data-invalid={datesProblem}
          aria-describedby={datesProblem ? "dates-problem" : undefined}
          className="min-w-0"
        >
          <legend className="mb-3 text-xl font-bold tracking-tight">{t.dates}</legend>
          {datesProblem && (
            <p id="dates-problem" className="mb-3 font-medium text-red-800">
              {t[datesProblem]}
            </p>
          )}
          <DatePicker
            first={addDays(today, 1)}
            chosen={dates}
            limit={maxDates}
            locale={locale}
            onToggle={(day) =>
              choose(
                dates.includes(day)
                  ? dates.filter((other) => other !== day)
                  : [...dates, day].toSorted(),
              )
            }
          />
        </fieldset>
        <div className="max-w-[34rem] lg:pt-12">
          <output ref={count} tabIndex={-1} className="block text-lg outline-none">
            {locked || dates.length < maxDates
              ? t.chosen(dates.length, maxDates)
              : t.allChosen(maxDates)}
          </output>
          {dates.length > 0 && (
            <ul className="mt-5 flex flex-wrap gap-x-3 gap-y-4">
              {dates.map((day) => (
                <li key={day} className="grid justify-items-center gap-1">
                  <DateTile day={day} locale={locale} />
                  {!locked && (
                    <button
                      type="button"
                      className="link px-2 py-1.5 font-medium"
                      onClick={() => {
                        choose(dates.filter((other) => other !== day));
                        count.current?.focus();
                      }}
                    >
                      {t.remove}{" "}
                      <span className="sr-only">
                        {formatDay(day, locale, { dateStyle: "full" })}
                      </span>
                    </button>
                  )}
                </li>
              ))}
            </ul>
          )}
        </div>
      </fieldset>
      <div className="mt-10">
        {conflict ? (
          seeBookings
        ) : (
          <Button pending={sending} className="w-full sm:w-auto sm:min-w-[22rem]">
            {sending ? messages[locale].sending : retry ? t.resend : t.send}
          </Button>
        )}
      </div>
    </form>
  );
}
