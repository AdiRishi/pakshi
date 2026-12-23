import type { WorkflowReport } from "@pakshi/staff";
import { useTranslation } from "react-i18next";

import { Mark, type Tone } from "../components/mark.tsx";

const tones: Record<WorkflowReport["status"], Tone> = {
  pending: "attention",
  queued: "attention",
  running: "attention",
  waiting: "attention",
  paused: "off",
  complete: "good",
  terminated: "off",
  errored: "bad",
  timed_out: "bad",
  missing_code: "bad",
};

export function RunMark({ status }: Pick<WorkflowReport, "status">) {
  const { t } = useTranslation();
  return <Mark tone={tones[status]}>{t(`activity.workflows.status.${status}`)}</Mark>;
}
