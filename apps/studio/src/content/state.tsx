import { useTranslation } from "react-i18next";

import type { Answer } from "../api.ts";
import { Mark, type Tone } from "../components/mark.tsx";
import { formatMoment } from "../format/dates.ts";
import { useClock } from "../shell/site.ts";

type State = Answer<"content.save_draft">;

/** Where an entry stands, in a few words that a visitor of the office would understand too. */
export function EntryMark({ state }: { state: State | null }) {
  const { t } = useTranslation();
  const clock = useClock();
  const [tone, text]: [Tone, string] = (() => {
    if (state?.problem) return ["bad", t("content.state.problem")];
    if (state?.scheduled)
      return [
        "waiting",
        t("content.state.scheduled", { when: formatMoment(state.scheduled.at, clock) }),
      ];
    if (!state?.published.length) return ["off", t("content.state.draft")];
    if (state.changed.length) return ["attention", t("content.state.changed")];
    return ["good", t("content.state.published")];
  })();
  return <Mark tone={tone}>{text}</Mark>;
}
