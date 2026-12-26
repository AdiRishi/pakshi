import { decimalsOf } from "@repo/definition/values";
import type { WireMoney } from "@repo/definition/wire";
import { LineChart, useFormat, useUi } from "@repo/ui";

import { useWords } from "../i18n/words.ts";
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
  const text = useWords(words);
  const { language } = useUi();
  const { money } = useFormat();
  const nameOf = usePointName(time.unit);
  // One point is no line, and its number stands above.
  if (now.length < 2) return null;
  const points = now.map(({ $money: [value] }, at) => {
    const [earlier] = before[at]?.$money ?? [];
    return {
      label: nameOf(time.now.days[at] ?? time.first),
      value,
      ...(earlier !== undefined && { before: earlier }),
    };
  });
  return (
    <LineChart
      title={title}
      points={points}
      names={{ value: text.these, before: text.before }}
      format={(value) => money(value, currency)}
      formatShort={(value) =>
        (value / 10 ** decimalsOf(currency)).toLocaleString(language, {
          style: "currency",
          currency,
          notation: "compact",
          maximumFractionDigits: 1,
        })
      }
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
