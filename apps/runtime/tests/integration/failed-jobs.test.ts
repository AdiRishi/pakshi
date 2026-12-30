import type { GivenUp } from "@repo/definition/deployment-api";
import { assert, expect, it } from "vitest";

import { rows } from "../support/database.ts";
import {
  advanceTo,
  askAsSite,
  handlersSeen,
  onSite,
  openAsColleague,
  openAsOwner,
  openSite,
  readEmails,
  settle,
  siteOf,
} from "../support/studio.ts";
import { openDeployer } from "./deployer.ts";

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
  await expect(owner.call("jobs.dismiss", { ids })).rejects.toMatchObject({ code: "not_found" });
  const again = (await problem())?.failedJobs;
  assert.isDefined(again);
  await owner.call("jobs.dismiss", { ids: again.ids });
  expect(await problem()).toBeUndefined();
  const { items } = await owner.call("activity.list", {
    search: null,
    cursor: null,
    kinds: ["job"],
  });
  expect(items).toMatchObject([
    { operation: "jobs.dismiss", thing: { name: '"broken" failed' } },
    { operation: "jobs.run_again", thing: { name: '"broken" failed' } },
  ]);
  expect(items[0]?.thing?.id).toBe(items[1]?.thing?.id);
});

const event = "form.submitted";
const heardBy = (...names: readonly string[]) =>
  siteOf({
    roles: { helper: { label: "Helper", can: ["enquiries.edit"] } },
    collections: { enquiries: { made: "form", fields: { town: { kind: "text" } } } },
    handlers: {
      events: names.map((name) => ({ event, name })),
      jobs: [],
      actions: [],
      reports: [],
      workflows: [],
    },
  });
async function submit(release?: number) {
  const body = new FormData();
  body.set("pakshi.opened", String(Date.now() - 60_000));
  body.set("town", "Leeds");
  const response = await onSite(
    "/pakshi/forms/enquiries",
    {
      method: "POST",
      body,
      headers: { Origin: "https://site.example", Accept: "application/json" },
    },
    release,
  );
  expect(response.status).toBe(200);
}
const hour = 3_600_000;

it("runs only the handler of an event again that failed, and names it for staff", async () => {
  await openSite(heardBy("broken", "Tell the desk"));
  const owner = await openAsOwner();
  await submit();
  await advanceTo(Date.now() + 7 * hour);

  const seen = (await handlersSeen()).filter((handler) => handler.startsWith("event:"));
  expect(seen.filter((handler) => handler === `event:${event}:Tell the desk`)).toHaveLength(1);
  expect(seen.length).toBeGreaterThan(2);
  expect(await owner.call("attention.list", {})).toContainEqual(
    expect.objectContaining({ section: "problem", title: '"broken" failed' }),
  );
});

it("keeps the current handler while a form submission waits for another attempt", async () => {
  await openSite(heardBy("broken"));
  await submit();
  await settle();
  await expect(openSite(heardBy("Tell the desk"))).rejects.toThrow(/422.*broken/u);
  const before = await handlersSeen();
  await advanceTo(Date.now() + 60_000);
  expect((await handlersSeen()).slice(before.length)).toContain(`event:${event}:broken`);
});

it("reports a late submission from an older Worker when its handler is gone", async () => {
  const previous = await openSite(heardBy("broken"));
  const owner = await openAsOwner();
  await openSite(heardBy("Tell the desk"));
  await submit(previous);
  await settle();
  expect(await owner.call("attention.list", {})).toContainEqual(
    expect.objectContaining({
      title: '"broken" failed',
      detail: expect.stringContaining("no handler with this name any more"),
      failedJobs: expect.objectContaining({ canRunAgain: false }),
    }),
  );
});

const withFailures = heardBy("broken");
const failingHandlers = { ...withFailures.handlers, workflows: [{ name: "follow-up", input: {} }] };

async function failFollowUp() {
  const ended = await askAsSite(
    "workflows.failed",
    {
      workflow: "follow-up",
      id: "run",
      from: null,
      error: "Asha is gone",
      refusal: { code: "invalid", says: "Asha Patel has a place already." },
    },
    null,
  );
  expect(ended.status).toBe(200);
}

it("writes to whoever can do something about each kind of problem, over three days", async () => {
  const start = new Date().setUTCHours(32, 0, 0, 0);
  const at = (days: number, hours: number, minutes = 0) =>
    start + ((days - 1) * 24 + hours - 8) * hour + minutes * 60_000;
  await openSite(
    siteOf({
      timeZone: "UTC",
      roles: {
        writer: { label: "Writer", can: ["articles.publish"] },
        till: { label: "Till", can: ["payments.record"] },
      },
      collections: {
        ...withFailures.collections,
        articles: {
          made: "content",
          path: "/news/$slug",
          fields: { title: { kind: "text" }, slug: { kind: "slug", from: "title" } },
        },
      },
      payments: { currencies: { GBP: "stripe" } },
      handlers: failingHandlers,
    }),
  );
  await advanceTo(start);
  const olga = await openAsOwner("Olga");
  const wes = await openAsColleague(olga, "Wes", "writer");
  await openAsColleague(olga, "Till", "till");
  let seen = (await readEmails()).length;
  /** Who got which problems until then. */
  const toldUntil = async (time: number) => {
    await advanceTo(time);
    const emails = (await readEmails()).slice(seen);
    seen += emails.length;
    return emails
      .filter(({ subject }) => subject.endsWith("something went wrong"))
      .map(({ to, text }) => ({
        to,
        about: ['"broken" failed', '"follow-up" failed', "Storm", "Membership"].filter((title) =>
          text.includes(title),
        ),
        text,
      }))
      .toSorted((a, b) => a.to.localeCompare(b.to));
  };
  const save = (id: string, title: string, revision: string | null) =>
    wes.call("content.save_draft", {
      collection: "articles",
      id,
      language: "en",
      values: { title, slug: "storm" },
      seo: null,
      revision,
    });

  // A handler fails for three visitors. Pakshi gives up after almost six hours.
  for (let i = 0; i < 3; i++) await submit();
  expect(await toldUntil(at(1, 13))).toEqual([]);
  const first = await toldUntil(at(1, 14));
  expect(first).toMatchObject([{ to: "olga@site.example", about: ['"broken" failed'] }]);
  expect(first[0]?.text).toContain("3 times");

  // Another kind goes out as soon as an hour has passed.
  await failFollowUp();
  expect(await toldUntil(at(1, 14, 30))).toEqual([]);
  expect(await toldUntil(at(1, 15))).toMatchObject([
    { to: "olga@site.example", about: ['"follow-up" failed'] },
  ]);

  // A planned page can't go online, and the writer can do something about that.
  const taken = await save("first", "The first one", null);
  await wes.call("content.publish", {
    collection: "articles",
    id: "first",
    languages: ["en"],
    revision: taken.revision,
  });
  const storm = { collection: "articles", id: "storm" };
  const { revision } = await save("storm", "Storm", null);
  await wes.call("content.schedule", { ...storm, languages: ["en"], at: at(1, 18), revision });
  await submit();
  expect(await toldUntil(at(1, 19))).toMatchObject([
    { to: "olga@site.example", about: ["Storm"] },
    { to: "wes@site.example", about: ["Storm"] },
  ]);

  // The bank of a buyer takes the money back in the evening. Pakshi asks the provider at night.
  const { ok: sale } = await (
    await askAsSite(
      "payments.start",
      {
        title: "Membership",
        amount: { $money: [2000, "GBP"] },
        returnTo: "/thanks",
        cameFrom: "/",
        taxCode: null,
        times: null,
        metadata: {},
        buyer: { name: null, email: "asha@example.com", place: null },
        creates: null,
        opens: null,
        until: null,
        every: null,
        first: null,
        for: null,
        once: null,
      },
      null,
    )
  ).json<{ ok: { url: string } }>();
  await (
    await openDeployer()
  ).post("/simulation/pay", JSON.stringify({ url: sale.url, outcome: "paid" }));
  await settle();
  await rows(`INSERT INTO pretend_bank (kind, id, value)
    SELECT 'refund', 'dispute', json_object('id', 'dispute', 'payment', 'checkout/' || id,
      'minorUnits', 2000, 'currency', 'GBP', 'why', 'dispute', 'ours', json('false'),
      'at', ${at(1, 19)}, 'fails', json('false'), 'decided', NULL)
    FROM pretend_bank WHERE kind = 'checkout'`);
  const page = await wes.call("content.open", storm);
  await save("storm", "Storm on Friday", page.state?.revision ?? null);
  expect(await toldUntil(at(2, 4))).toMatchObject([
    { to: "olga@site.example", about: ["Membership"] },
    { to: "till@site.example", about: ["Membership"] },
  ]);

  // The handler failed again in the first night. That waits until about a day after the first email.
  expect(await toldUntil(at(2, 12))).toEqual([]);
  expect(await toldUntil(at(2, 14))).toMatchObject([
    { to: "olga@site.example", about: ['"broken" failed'] },
  ]);
  expect(await toldUntil(at(3, 24))).toEqual([]);
});

it("reports failure counts to the deployer without exposing form answers or workflow errors", async () => {
  await openSite({ ...withFailures, handlers: failingHandlers });
  await submit();
  await submit();
  await failFollowUp();
  await advanceTo(Date.now() + 7 * hour);

  const deployer = await openDeployer();
  const answer = await (await deployer.get("/deploy/problems")).json<{ problems: GivenUp[] }>();
  const { problems } = answer;
  expect(problems).toHaveLength(2);
  expect(problems).toContainEqual(
    expect.objectContaining({
      what: `event:${event}:broken`,
      count: 2,
      request: expect.any(String),
    }),
  );
  expect(problems).toContainEqual(
    expect.objectContaining({ what: "workflow:follow-up", count: 1 }),
  );
  expect(JSON.stringify(answer)).not.toMatch(/Leeds|Asha|It is broken/iu);
});
