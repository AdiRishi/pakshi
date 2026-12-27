import { checkSchedule } from "@repo/definition/check";
import { expect, it } from "vitest";

import { schedules } from "../schedules.ts";

const invalid = [
  "0 0 9 * * *",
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

it("accepts five-field schedules that can run and rejects impossible dates and malformed expressions", () => {
  const accepted = [...schedules, ...invalid].filter(
    (cron) => !checkSchedule("register", cron).length,
  );
  expect(accepted).toEqual(schedules);
});
