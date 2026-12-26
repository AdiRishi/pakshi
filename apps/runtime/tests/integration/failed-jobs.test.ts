import { expect, it } from "vitest";

import {
  advanceTo,
  handlersSeen,
  openAsColleague,
  openAsOwner,
  openSite,
  settle,
  siteOf,
} from "../support/studio.ts";

it("lets staff try again what Pakshi has given up, or dismiss it", async () => {
  const start = new Date(Date.now() + 3_600_000);
  const cron = `${start.getUTCMinutes()} ${start.getUTCHours()} ${start.getUTCDate()} ${start.getUTCMonth() + 1} *`;
  const handlers = { events: [], actions: [], reports: [], workflows: [] };
  await openSite(
    siteOf({ timeZone: "UTC", handlers: { ...handlers, jobs: [{ name: "broken", cron }] } }),
  );
  const owner = await openAsOwner();
  await advanceTo(start.getTime());
  const problem = async () =>
    (await owner.call("attention.list", {})).find(({ section }) => section === "problem");
  expect((await problem())?.failedJobs).toBeUndefined();
  await advanceTo(start.getTime() + 7 * 3_600_000);
  const ids = (await problem())?.failedJobs?.ids ?? [""];

  const manager = await openAsColleague(owner, "Edda", "manager");
  await expect(manager.call("jobs.run_again", { ids })).rejects.toMatchObject({
    code: "not_found",
  });
  const before = await handlersSeen();
  await owner.call("jobs.run_again", { ids });
  await settle();
  expect(await handlersSeen()).toEqual([...before, "job:broken"]);

  await advanceTo(start.getTime() + 14 * 3_600_000);
  await owner.call("jobs.dismiss", { ids });
  expect(await problem()).toBeUndefined();
});
