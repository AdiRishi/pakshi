import { useFormat, useUi } from "@repo/ui";

import { useWords } from "../../i18n/words.ts";
import type { TaxKind, TaxRate } from "./data.ts";
import { words } from "./words.ts";

/** Writes rates, such as "VAT 20%", and since when they count. */
export function useRateText() {
  const text = useWords(words);
  const { language } = useUi();
  const { day, money } = useFormat();
  const percent = new Intl.NumberFormat(language, { style: "percent", maximumFractionDigits: 4 });
  const partsText = (parts: TaxRate["parts"]) =>
    parts.length
      ? parts
          .map((part) => `${part.name} ${percent.format(part.percent / 100)}`)
          .reduce(text.joined)
      : text.exempt;

  const rate = ({ parts, cheaper }: TaxRate) =>
    cheaper
      ? text.upTo(partsText(cheaper.parts), money(...cheaper.upTo.$money), partsText(parts))
      : partsText(parts);
  const whose = ({ id, from }: TaxRate) => {
    if (id !== null && from !== null) return text.yours(day(from));
    return from === null ? text.pakshis : text.pakshisFrom(day(from));
  };
  return {
    rate,
    whose,
    /** Whose rate it is now, and what comes after it. */
    standing: ({ now, later: [next] }: TaxKind) =>
      [now && whose(now), next && next.from !== null && text.laterRate(rate(next), day(next.from))]
        .filter(Boolean)
        .join(". "),
  };
}
