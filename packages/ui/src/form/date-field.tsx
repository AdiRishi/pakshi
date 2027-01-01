import { readLocal, resolveLocal, parseInstant, zoned } from "@repo/definition/time";
import {
  CalendarGrid,
  CalendarHeading,
  CalendarNext,
  CalendarPrevious,
  DatePicker,
  DatePickerContent,
  DatePickerInput,
  DatePickerPreset,
  DatePickerTrigger,
} from "@ui-sdk/react/date-picker";
import { Field as BaseField } from "@ui-sdk/react/field";
import { renderElement } from "@ui-sdk/react/primitive";
import { TimeInput, TimeInputSegment } from "@ui-sdk/react/time-input";
import { CalendarDays, ChevronLeft, ChevronRight } from "lucide-react";
import { useState, type ReactNode } from "react";

import { useUi } from "../app/context.ts";
import { Field, frameOf, type FieldProps } from "./field.tsx";
import { Unreadable } from "./unreadable.tsx";
import { useHasLeft } from "./use-has-left.ts";

/** A calendar day, such as "2026-12-28". */
export type Day = string;
/** The first and the last day, both of them included. */
export type Days = readonly [Day, Day];

/** The month that opens. Icons of our own, because ui-sdk's theme draws its arrows over the text. */
function CalendarPopup({ children }: { children?: ReactNode }) {
  const { texts } = useUi();
  return (
    <DatePickerContent aria-label={texts.date.calendar}>
      <CalendarPrevious aria-label={texts.date.previousMonth}>
        <ChevronLeft aria-hidden className="rtl:-scale-x-100" />
      </CalendarPrevious>
      <CalendarHeading />
      <CalendarNext aria-label={texts.date.nextMonth}>
        <ChevronRight aria-hidden className="rtl:-scale-x-100" />
      </CalendarNext>
      <CalendarGrid />
      {children}
    </DatePickerContent>
  );
}

/** Says so when somebody typed what is no day. Two days are a group with a name of its own. */
function useUnreadable(Element: "div" | "fieldset" = "div") {
  const { texts } = useUi();
  return (props: { readonly children?: ReactNode }, { invalid }: { readonly invalid: boolean }) => (
    <Element {...props}>
      {props.children}
      {invalid && <Unreadable>{texts.date.unreadable}</Unreadable>}
    </Element>
  );
}

interface DateFieldProps extends FieldProps<Day | null> {
  min?: Day;
  max?: Day;
}

export function DateField({ min, max, ...field }: DateFieldProps) {
  const { language, timeZone, texts } = useUi();
  return (
    <Field {...frameOf(field)}>
      <DatePicker
        value={field.value}
        onValueChange={(value) => field.onChange(Array.isArray(value) ? null : value)}
        min={min}
        max={max}
        locale={language}
        timeZone={timeZone}
        presentation="auto"
        render={useUnreadable()}
      >
        <div className="flex gap-1">
          <DatePickerInput aria-required={field.isRequired} />
          <DatePickerTrigger aria-label={texts.date.choose(field.label)}>
            <CalendarDays aria-hidden />
          </DatePickerTrigger>
        </div>
        <CalendarPopup />
      </DatePicker>
    </Field>
  );
}

interface DateRangeFieldProps extends FieldProps<Days | null> {
  min?: Day;
  max?: Day;
  /** Ranges to choose with one press, such as "Last 7 days". */
  presets?: readonly { readonly label: string; readonly days: Days }[];
}

export function DateRangeField({ min, max, presets = [], ...field }: DateRangeFieldProps) {
  const { language, timeZone, texts } = useUi();
  return (
    <Field {...frameOf(field)}>
      <DatePicker
        mode="range"
        value={field.value ? [...field.value] : null}
        onValueChange={(value) => field.onChange(Array.isArray(value) ? value : null)}
        min={min}
        max={max}
        locale={language}
        timeZone={timeZone}
        presentation="auto"
        aria-label={field.label}
        className="w-full max-w-72"
        render={useUnreadable("fieldset")}
      >
        <div className="flex items-center gap-1">
          <DatePickerInput
            aria-label={texts.date.from(field.label)}
            aria-required={field.isRequired}
          />
          <DatePickerInput
            end
            aria-label={texts.date.until(field.label)}
            aria-required={field.isRequired}
          />
          <DatePickerTrigger aria-label={texts.date.choose(field.label)}>
            <CalendarDays aria-hidden />
          </DatePickerTrigger>
        </div>
        <CalendarPopup>
          {presets.length > 0 && (
            <div className="border-border mt-2 flex flex-wrap gap-1 border-t pt-2">
              {presets.map(({ label, days }) => (
                <DatePickerPreset key={label} value={[...days]}>
                  {label}
                </DatePickerPreset>
              ))}
            </div>
          )}
        </CalendarPopup>
      </DatePicker>
    </Field>
  );
}

interface TimeFieldProps extends FieldProps<string | null> {
  min?: string;
  max?: string;
}

/** The time on a clock with 24 hours, such as "18:30", shown as the reader writes it. */
export const TimeField = ({ min, max, ...field }: TimeFieldProps) => (
  <Field {...frameOf(field)}>
    <Time {...field} min={min} max={max} />
  </Field>
);

function Time({ value, onChange, min, max, label }: TimeFieldProps) {
  const { language, texts } = useUi();
  return (
    <TimeInput
      value={value}
      onValueChange={(next) => onChange(next)}
      min={min}
      max={max}
      locale={language}
      aria-label={label}
    >
      {({ segments }) =>
        segments.map((segment) => (
          <TimeInputSegment
            key={segment.key}
            segment={segment}
            // ui-sdk says "Empty" in English and has no option for it.
            {...(segment.empty && {
              render: (props) =>
                renderElement("input", { ...props, "aria-valuetext": texts.date.empty }),
            })}
          />
        ))
      }
    </TimeInput>
  );
}

const partsOf = (value: string | null) => {
  const [day = "", time = ""] = value?.split("T") ?? [];
  return { day, time: time.slice(0, 5) };
};

/** A moment as the clock of the site shows it, such as "2026-12-28T18:30", with an optional offset on a repeated hour. */
export function MomentField(field: FieldProps<string | null>) {
  const { language, timeZone, texts } = useUi();
  // Somebody chooses the day before the time, and a day alone is no moment.
  const [draft, setDraft] = useState({ ...partsOf(field.value), value: field.value });
  const { hasLeft, onBlur } = useHasLeft();
  const { day, time } = draft.value === field.value ? draft : partsOf(field.value);

  const written = `${day}T${time}`;
  const saved = parseInstant(field.value ?? "");
  const local =
    saved !== undefined && field.value?.startsWith(written)
      ? zoned(saved, timeZone).toPlainDateTime()
      : readLocal(written);
  const first = local && resolveLocal(local, timeZone);
  const second = local && resolveLocal(local, timeZone, "later");
  const skipped = Boolean(day && time && first === undefined);

  function change(next: { readonly day: string; readonly time: string }) {
    const value = next.day && next.time ? `${next.day}T${next.time}` : null;
    if (value) {
      const nextLocal = readLocal(value);
      if (!nextLocal || resolveLocal(nextLocal, timeZone) === undefined) {
        setDraft({ ...next, value: field.value });
        return;
      }
    }
    setDraft({ ...next, value });
    field.onChange(value);
  }

  const zone = new Intl.DateTimeFormat(language, { timeZoneName: "longGeneric", timeZone })
    .formatToParts()
    .find(({ type }) => type === "timeZoneName")?.value;
  return (
    <Field {...frameOf(field)} hint={field.hint ?? zone}>
      <div className="flex flex-wrap items-start gap-2" onBlur={onBlur}>
        <DatePicker
          value={day || null}
          onValueChange={(value) =>
            change({ day: Array.isArray(value) ? "" : (value ?? ""), time })
          }
          locale={language}
          timeZone={timeZone}
          presentation="auto"
          className="w-40"
          render={useUnreadable()}
        >
          <div className="flex gap-1">
            <DatePickerInput aria-label={texts.date.dayOf(field.label)} />
            <DatePickerTrigger aria-label={texts.date.choose(field.label)}>
              <CalendarDays aria-hidden />
            </DatePickerTrigger>
          </div>
          <CalendarPopup />
        </DatePicker>
        {/* A field of its own, because ui-sdk gives one id to the control of a field. */}
        <BaseField>
          <Time
            label={texts.date.timeOf(field.label)}
            value={time || null}
            onChange={(value) => change({ day, time: value ?? "" })}
          />
        </BaseField>
        {first !== undefined && second !== undefined && first !== second && (
          <select
            aria-label={texts.date.offset(field.label)}
            className="border-border rounded-md border px-2 py-1"
            value={saved === second ? second : first}
            onChange={(event) =>
              field.onChange(
                zoned(Number(event.target.value), timeZone).toString({ timeZoneName: "never" }),
              )
            }
          >
            {[first, second].map((at) => (
              <option key={at} value={at}>
                UTC{zoned(at, timeZone).offset}
              </option>
            ))}
          </select>
        )}
      </div>
      {skipped && <Unreadable>{texts.date.skipped}</Unreadable>}
      {Boolean(day) !== Boolean(time) && (
        <Unreadable isShown={hasLeft}>
          {day ? texts.date.timeMissing : texts.date.dayMissing}
        </Unreadable>
      )}
    </Field>
  );
}
