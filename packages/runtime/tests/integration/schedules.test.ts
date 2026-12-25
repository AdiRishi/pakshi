import { checkSchedule } from "@repo/definition/check";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import { expect, it } from "vitest";

import { nextRun } from "../../src/jobs/schedules.ts";

const comes = [
  "* * * * *",
  "0 9 * * *",
  "  0  9 * * * ",
  "05 09 * * *",
  "59 23 31 12 7",
  "*/15 8-18 * * mon-fri",
  "*/59 * * * *",
  "*/1 * * * *",
  "5/10 * * * 7",
  "0-30/10 * * * *",
  "1,2,3-5 * * * *",
  "0,*/20 * * * *",
  "*,5 * * * *",
  "0 0 1,15 jan-jun/2 *",
  "0 0 1 JAN Mon",
  "0 0 * * 0-7",
  "0 0 * * 5-7",
  "0 0 29 2 *",
  "0 0 31 2 sun",
  "0 0 30 2 1-7",
  "0 0 30 2 1,*",
  "0 0 30,1 2 *",
  "0 0 31 */2 *",
];
const neverComes = [
  "",
  "every day",
  "@daily",
  "0 9 * *",
  "0 24 * * *",
  "60 * * * *",
  "0 0 0 * *",
  "0 0 * 0 *",
  "0 0 * 13 *",
  "0 9 * * 8",
  "0 9 * * fun",
  "0 9 mon * *",
  "0 9-5 * * *",
  "0 0 * * sat-sun",
  "0 1-2-3 * * *",
  "0 1- * * *",
  "-1 * * * *",
  "1.5 * * * *",
  "1, * * * *",
  "*/0 * * * *",
  "*/60 * * * *",
  "*/ * * * *",
  "*/5/2 * * * *",
  "*-5 * * * *",
  "? * * * *",
  "0 0 30 2 *",
  "0 0 31 4,6 *",
  "0 0 30 2 */2",
  "0 0 30 2 *,1",
];

it("starts exactly the schedules that the check lets into a definition", () => {
  const lines = [...comes, ...neverComes];
  const isStarted = (cron: string) =>
    Exit.isSuccess(Effect.runSyncExit(nextRun({ cron, timeZone: "Asia/Kolkata" }, 0)));
  expect(lines.filter((cron) => !checkSchedule("tidy", cron).length)).toEqual(comes);
  expect(lines.filter(isStarted)).toEqual(comes);
  // Effect also reads a part for seconds, so only the check keeps it out.
  expect(checkSchedule("tidy", "0 0 9 * * *")).toHaveLength(1);
});
