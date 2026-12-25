import { useTranslation } from "react-i18next";

import { formatMoment } from "../format/dates.ts";
import { Section } from "../layout/page.tsx";
import { useClock } from "../shell/site.ts";
import type { Payment } from "./data.ts";

/** What happened to a payment or a membership, the oldest first. */
export function Story({ story }: Pick<Payment, "story">) {
  const { t } = useTranslation();
  const clock = useClock();
  return (
    <Section title={t("payments.story")}>
      <ol className="grid gap-3">
        {story.map(({ at, words }, index) => (
          <li key={index} className="grid gap-x-8 sm:grid-cols-[minmax(7rem,11rem)_minmax(0,1fr)]">
            <span className="text-muted-foreground">{formatMoment(at, clock)}</span>
            <span className="text-pretty wrap-anywhere">{words}</span>
          </li>
        ))}
      </ol>
    </Section>
  );
}
