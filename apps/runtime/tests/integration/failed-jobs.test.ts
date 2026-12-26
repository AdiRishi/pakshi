import { expect, it } from "vitest";

import {
  advanceTo,
  handlersSeen,
  onSite,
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

const event = "form.submitted";
const heardBy = (...names: readonly string[]) =>
  siteOf({
    collections: { enquiries: { made: "form", fields: { town: { kind: "text" } } } },
    handlers: {
      events: names.map((name) => ({ event, name })),
      jobs: [],
      actions: [],
      reports: [],
      workflows: [],
    },
  });
async function submit() {
  const body = new FormData();
  body.set("pakshi.opened", String(Date.now() - 60_000));
  body.set("town", "Leeds");
  await onSite("/pakshi/forms/enquiries", {
    method: "POST",
    body,
    headers: { Origin: "https://site.example", Accept: "application/json" },
  });
}

it("runs only the handler of an event again that failed, and names it for staff", async () => {
  await openSite(heardBy("broken", "Tell the desk"));
  const owner = await openAsOwner();
  await submit();
  await advanceTo(Date.now() + 7 * 3_600_000);

  const seen = (await handlersSeen()).filter((handler) => handler.startsWith("event:"));
  expect(seen.filter((handler) => handler === `event:${event}:Tell the desk`)).toHaveLength(1);
  expect(seen.length).toBeGreaterThan(2);
  expect(await owner.call("attention.list", {})).toContainEqual(
    expect.objectContaining({ section: "problem", title: '"broken" failed' }),
  );
});

it("gives up at once what waited for a handler that has another name now, and says so", async () => {
  await openSite(heardBy("broken"));
  const owner = await openAsOwner();
  await submit();
  await settle();
  await openSite(heardBy("Tell the desk"));
  const before = await handlersSeen();
  await advanceTo(Date.now() + 60_000);
  expect(await handlersSeen()).toEqual(before);
  expect(await owner.call("attention.list", {})).toContainEqual(
    expect.objectContaining({
      title: '"broken" failed',
      detail: expect.stringContaining("no handler with this name any more"),
      failedJobs: expect.objectContaining({ canRunAgain: false }),
    }),
  );
});
