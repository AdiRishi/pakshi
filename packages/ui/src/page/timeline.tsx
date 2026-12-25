import { momentText } from "@repo/definition/values";
import {
  Timeline as BaseTimeline,
  TimelineConnector,
  TimelineDescription,
  TimelineItem,
  TimelineMarker,
  TimelineTime,
  TimelineTitle,
} from "@ui-sdk/react/timeline";
import type { ReactNode } from "react";

import { useUi } from "../app/context.ts";
import type { Tone } from "./mark.tsx";

export interface Happening {
  readonly id: string;
  /** In milliseconds since 1970. */
  readonly at: number;
  /** What happened, and who did it, such as "Meera Joshi sent it". */
  readonly title: string;
  readonly detail?: ReactNode;
  readonly tone?: Tone;
}

/** What happened, the newest first. */
export function Timeline({ label, items }: { label: string; items: readonly Happening[] }) {
  const { language, timeZone } = useUi();
  return (
    <BaseTimeline aria-label={label}>
      {items
        .toSorted((one, other) => other.at - one.at)
        .map(({ id, at, title, detail, tone = "neutral" }) => (
          <TimelineItem key={id} value={id}>
            <TimelineMarker data-tone={tone} />
            <TimelineConnector />
            <TimelineTitle>{title}</TimelineTitle>
            <TimelineTime dateTime={new Date(at).toISOString()}>
              {momentText(at, { locale: language, timeZone })}
            </TimelineTime>
            {detail !== undefined && <TimelineDescription>{detail}</TimelineDescription>}
          </TimelineItem>
        ))}
    </BaseTimeline>
  );
}
