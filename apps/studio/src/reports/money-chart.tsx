import { moneyFormat } from "@repo/definition/numbers";
import { timeText } from "@repo/definition/time";
import type { WireMoney } from "@repo/definition/wire";
import { LineChart, useFormat, useUi } from "@repo/ui";

import { toLocalInput } from "../format/clock.ts";
import { useWords } from "../i18n/words.ts";
import { useClock } from "../shell/site.ts";
import { words } from "./time-words.ts";
import type { ReportTime } from "./times.ts";

interface MoneyChartProps {
  title: string;
  currency: string;
  time: ReportTime;
  /** One amount for each step of the time, and the same for the time before. */
  now: readonly WireMoney[];
  before: readonly WireMoney[];
}

/** Amounts day by day, week by week or month by month, beside those of the time before. */
export function MoneyChart({ title, currency, time, now, before }: MoneyChartProps) {
  const clock = useClock();
  const text = useWords(words);
  const { language } = useUi();
  const { money } = useFormat();
  const options = { timeZone: clock.timeZone, day: "numeric", month: "short" } as const;
  const short = new Intl.DateTimeFormat(language, options);
  const dates = new Intl.DateTimeFormat(language, { ...options, year: "numeric" });
  const axis = moneyFormat(currency, language, {
    notation: "compact",
    minimumFractionDigits: 0,
    maximumFractionDigits: 1,
  });
  const range = (span: ReportTime["now"]) => dates.formatRange(span.from, span.until - 1);
  const end = time.before.until;
  const cutoff = toLocalInput(end, clock).endsWith("T00:00")
    ? ""
    : ` ${text.until(timeText(end, clock))}`;
  const compared = range(time.before) + cutoff;
  if (now.length === 1) {
    const prior = before[0];
    return prior ? (
      <p className="text-muted-foreground">
        {title} · {compared} · {money(prior.$money[0], currency)}
      </p>
    ) : null;
  }
  const pointDates = time.first.slice(0, 4) === time.last.slice(0, 4) ? short : dates;
  const period = (span: ReportTime["now"], index: number) => {
    const start = span.steps[index];
    return start === undefined
      ? "–"
      : pointDates.formatRange(start, (span.steps[index + 1] ?? span.until) - 1);
  };
  const points = Array.from({ length: Math.max(now.length, before.length) }, (_, index) => {
    const current = period(time.now, index);
    const earlier = before[index]?.$money[0];
    const start = time.now.steps[index];
    return {
      tick: start === undefined ? "" : short.format(start),
      label: earlier === undefined ? current : `${current} / ${period(time.before, index)}`,
      value: now[index]?.$money[0] ?? null,
      ...(earlier !== undefined && { before: earlier }),
    };
  });
  return (
    <LineChart
      title={title}
      points={points}
      names={{ value: range(time.now), ...(before.length > 0 && { before: compared }) }}
      format={(value) => money(value, currency)}
      // A mark on the axis can stand between two of the smallest units.
      formatShort={(value) => axis(Math.round(value))}
    />
  );
}

/** How much more or less it is than before. Nothing to compare with if there was nothing before. */
export function useChange() {
  const { than } = useWords(words);
  return (now: number, before: number | undefined, isLessBetter = false) =>
    before ? { by: (now - before) / before, than, isLessBetter } : undefined;
}

export function usePointName(unit: ReportTime["unit"]) {
  const text = useWords(words);
  const { language } = useUi();
  const { day } = useFormat();
  return (first: string) => {
    if (unit === "day") return day(first);
    if (unit === "week") return text.weekFrom(day(first));
    return new Date(first).toLocaleDateString(language, {
      month: "long",
      year: "numeric",
      timeZone: "UTC",
    });
  };
}
