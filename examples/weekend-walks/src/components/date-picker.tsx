import { type KeyboardEvent, useEffect, useId, useRef, useState } from "react";

import { bookingMessages } from "../booking-messages";
import { addDays, addMonths, formatDay, weekdayOf } from "../dates";
import type { Locale } from "../locale";
import { MonthGrid } from "./month-grid";

function dayFor(key: string, day: string) {
  switch (key) {
    case "ArrowLeft":
      return addDays(day, -1);
    case "ArrowRight":
      return addDays(day, 1);
    case "ArrowUp":
      return addDays(day, -7);
    case "ArrowDown":
      return addDays(day, 7);
    case "Home":
      return addDays(day, -weekdayOf(day));
    case "End":
      return addDays(day, 6 - weekdayOf(day));
    case "PageUp":
      return addMonths(day, -1);
    case "PageDown":
      return addMonths(day, 1);
    default:
      return undefined;
  }
}

interface StepProps {
  label: string;
  path: string;
  disabled?: boolean;
  onClick: () => void;
}

function Step({ label, path, disabled = false, onClick }: StepProps) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-disabled={disabled}
      onClick={() => {
        if (!disabled) onClick();
      }}
      className="hover:bg-foam grid size-11 place-items-center rounded-full aria-disabled:cursor-default aria-disabled:bg-transparent aria-disabled:opacity-35"
    >
      <svg viewBox="0 0 24 24" aria-hidden className="size-6 fill-none stroke-current stroke-3">
        <path d={path} strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    </button>
  );
}

interface DatePickerProps {
  /** The first day the visitor can choose. */
  first: string;
  chosen: readonly string[];
  limit: number;
  locale: Locale;
  onToggle: (day: string) => void;
}

/** One day is in the tab order. The arrow keys move between days and months. */
export function DatePicker({ first, chosen, limit, locale, onToggle }: DatePickerProps) {
  const t = bookingMessages[locale];
  const id = useId();
  const [reached, setReached] = useState(first);
  const day = reached < first ? first : reached;
  const month = day.slice(0, 7);
  const grid = useRef<HTMLTableElement>(null);
  const movesFocus = useRef(false);

  useEffect(() => {
    if (!movesFocus.current) return;
    movesFocus.current = false;
    grid.current?.querySelector<HTMLElement>('button[tabindex="0"]')?.focus();
  }, [day]);

  function onKeyDown(event: KeyboardEvent) {
    const next = dayFor(event.key, day);
    if (!next) return;
    event.preventDefault();
    const target = next < first ? first : next;
    if (target === day) return;
    movesFocus.current = true;
    setReached(target);
  }

  return (
    <div className="max-w-[22rem]">
      <div className="mb-3 flex items-center justify-between">
        <p
          id={id}
          aria-live="polite"
          className="text-lg font-bold tracking-tight first-letter:uppercase"
        >
          {formatDay(day, locale, { month: "long", year: "numeric" })}
        </p>
        <div className="-mr-2.5 flex">
          <Step
            label={t.previousMonth}
            path="m14 6-6 6 6 6"
            disabled={month === first.slice(0, 7)}
            onClick={() => setReached(`${addMonths(day, -1).slice(0, 7)}-01`)}
          />
          <Step
            label={t.nextMonth}
            path="m10 6 6 6-6 6"
            onClick={() => setReached(`${addMonths(day, 1).slice(0, 7)}-01`)}
          />
        </div>
      </div>
      <MonthGrid
        ref={grid}
        role="grid"
        aria-labelledby={id}
        month={month}
        locale={locale}
        onKeyDown={onKeyDown}
      >
        {(shown) => {
          const number = Number(shown.slice(-2));
          if (shown < first) return <span className="unavailable">{number}</span>;
          const pressed = chosen.includes(shown);
          const refused = !pressed && chosen.length >= limit;
          return (
            <button
              type="button"
              tabIndex={shown === day ? 0 : -1}
              aria-pressed={pressed}
              aria-disabled={refused}
              aria-label={formatDay(shown, locale, { dateStyle: "full" })}
              onClick={() => {
                setReached(shown);
                if (!refused) onToggle(shown);
              }}
            >
              <span>{number}</span>
            </button>
          );
        }}
      </MonthGrid>
    </div>
  );
}
