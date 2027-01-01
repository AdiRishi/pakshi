import type { Notice } from "@repo/cloud-contract";
import { day } from "@repo/definition/time";

import { say } from "../say";
import { site } from "../site";
import type { readLastRewind } from "./rewinds";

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
  // Nobody here knows if the command still runs. It sends the data to the project itself.
  if (restoring !== null && !isOffline)
    notices.push({
      title: "This project waits for the rest of a backup",
      text: "Until all of the data is here, nobody can open the site or its Studio. If the restore still runs on somebody's computer, let it finish. If it stopped, run it again with the same folder, and it goes on from there. To start without the backup, deploy the site. That only works while none of the data is here.",
      command: "npx pakshi restore <folder>",
    });
  if (!rewind) return notices;
  const { to, doneAt, undo, problem, earlier } = rewind;
  if (!doneAt && !isWorking)
    notices.push({
      title: "The records haven't gone back yet",
      text: `They go back to ${say(to)} once the site is online again.`,
      command: null,
    });
  // After a day, only the page about the data has it.
  const isRecent = (done: Date) => done.getTime() >= site.now().getTime() - day;
  if (!doneAt || isOffline) return notices;
  if (problem !== null && isRecent(doneAt))
    notices.push({
      title: "The records are as they were before",
      text: `They should have gone back to ${say(to)}. ${problem}`,
      command: null,
    });
  const back = undo ? { to, doneAt, undo } : earlier;
  if (back && isRecent(back.doneAt))
    notices.push({
      title: "The records were taken back",
      text: `Since ${say(back.doneAt)}, they are as they were on ${say(back.to)}. This command returns to those from before.`,
      command: rewindCommand(back.undo),
    });
  return notices;
}

const rewindCommand = (to: Date) => `npx pakshi rewind ${to.toISOString()}`;
