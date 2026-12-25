import type { Notice } from "@repo/cloud-contract";

import { site } from "../site";
import { say } from "../words";
import type { readLastRewind } from "./rewinds";

const day = 24 * 60 * 60 * 1000;

/** What a project's page and `pakshi status` say about its data. */
export function noticesFor({
  restoring,
  isWorking,
  isOffline,
  rewind,
}: {
  readonly restoring: string | null;
  readonly isWorking: boolean;
  readonly isOffline: boolean;
  readonly rewind: Awaited<ReturnType<typeof readLastRewind>>;
}): readonly Notice[] {
  const notices: Notice[] = [];
  if (restoring !== null && !isWorking && !isOffline)
    notices.push({
      title: "A restore hasn't finished",
      text: "Not all of the data is there. Run the restore again with the same folder, and it goes on. If none of the data came through, you can also deploy, and the site starts without it.",
      command: "npx pakshi restore <folder>",
    });
  if (!rewind) return notices;
  const { to, doneAt, undo, problem } = rewind;
  if (!doneAt && !isWorking)
    notices.push({
      title: "The records haven't gone back yet",
      text: `They go back to ${say(to)} once the site is online again.`,
      command: null,
    });
  // After a day, only the page about the data has it.
  if (!doneAt || isOffline || doneAt.getTime() < site.now().getTime() - day) return notices;
  if (problem !== null)
    notices.push({
      title: "The records are as they were before",
      text: `They should have gone back to ${say(to)}. ${problem}`,
      command: null,
    });
  if (undo)
    notices.push({
      title: "The records were taken back",
      text: `Since ${say(doneAt)}, they are as they were on ${say(to)}. This command returns to those from before.`,
      command: rewindCommand(undo),
    });
  return notices;
}

export const rewindCommand = (to: Date) => `npx pakshi rewind ${to.toISOString()}`;
