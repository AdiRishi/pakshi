import * as Schema from "effect/Schema";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { openSite } from "../site.ts";

const now = new Date("2027-01-01T09:00:00Z");
const inDays = (days: number) => new Date(now.getTime() + days * 86_400_000);

beforeEach(() => vi.useFakeTimers({ toFake: ["Date"], now }));
afterEach(() => vi.useRealTimers());

const asha = "asha@home.example";

it("keeps a course open until the last reason for it ends", async () => {
  const site = await openSite();
  const accountId = await site.addAccount(asha);
  const bought = { accountId, kind: "payment", id: "p1" } as const;
  const member = { accountId, kind: "subscription", id: "s1" } as const;
  await site.change(({ give }) => give(bought, { courses: "yoga" }, { until: null }));
  expect(await site.settle()).toEqual([`started ${asha} courses/yoga`]);
  await site.change(({ give }) => give(member, { courses: "all" }, { until: inDays(30) }));
  expect(await site.settle()).toEqual([`started ${asha} courses/all`]);

  await site.change(({ end }) => end(member, "refunded"));
  expect(await site.has(accountId, "courses", "yoga")).toBe(true);
  expect(await site.has(accountId, "courses", "chess")).toBe(false);
  expect(await site.settle()).toEqual([`ended ${asha} courses/all refunded`]);

  // One plan takes over from another in one batch, and nothing changes for the member.
  const newer = { accountId, kind: "subscription", id: "s2" } as const;
  await site.change(({ give }) => give(newer, { courses: ["yoga"] }, { until: inDays(30) }));
  await site.change(({ end }) => end(bought, "refunded"));
  expect(await site.settle()).toEqual([]);

  // A provider can report a payment again after it was refunded.
  await site.change(
    ({ end }) => end(newer, "refunded"),
    ({ give }) => give(bought, { courses: "yoga" }, { until: null }),
  );
  expect(await site.has(accountId, "courses", "yoga")).toBe(false);
  expect(await site.settle()).toEqual([`ended ${asha} courses/yoga refunded`]);
});

it("tells the site once when time runs out", async () => {
  const site = await openSite();
  const accountId = await site.addAccount(asha);
  const until = { $date: inDays(2).toISOString() };
  await site.ask("access.give", { accountId, opens: { courses: "yoga" }, until });
  const member = { accountId, kind: "subscription", id: "s1" } as const;
  await site.change(({ give }) =>
    give(
      member,
      { books: "all" },
      { until: inDays(1), closesAt: inDays(8), closesAs: "payment_failed" },
    ),
  );
  await site.settle();

  vi.setSystemTime(inDays(2));
  expect(await site.has(accountId, "courses", "yoga")).toBe(false);
  // The card failed at the end of the first day, and is tried again for a week.
  expect(await site.has(accountId, "books", "maps")).toBe(true);
  expect(await site.settle()).toEqual([`ended ${asha} courses/yoga expired`]);
  vi.setSystemTime(new Date(inDays(2).getTime() + 5 * 60_000));
  expect(await site.settle()).toEqual([]);

  await site.change(({ change }) => change(member, { until: inDays(32) }));
  vi.setSystemTime(inDays(20));
  expect(await site.settle()).toEqual([]);
  vi.setSystemTime(inDays(33));
  expect(await site.settle()).toEqual([`ended ${asha} books/all expired`]);
  vi.setSystemTime(inDays(34));
  expect(await site.settle()).toEqual([]);
});

it("has a moment for each account, so that nobody else's puts it off", async () => {
  const site = await openSite();
  const [first, second] = [await site.addAccount(asha), await site.addAccount("bela@home.example")];
  const give = (accountId: string, days: number) => {
    const until = { $date: inDays(days).toISOString() };
    return site.ask("access.give", { accountId, opens: { courses: "yoga" }, until });
  };
  await give(first, 1);
  await site.settle();
  await give(second, 9);
  await site.settle();
  const planned = await site.rows("SELECT due_at FROM pakshi_jobs ORDER BY due_at");
  expect(planned).toEqual([inDays(1), inDays(9)].map((day) => ({ due_at: day.getTime() })));
});

it("ends what was given, and leaves what was paid for", async () => {
  const site = await openSite();
  const accountId = await site.addAccount(asha);
  const opens = { courses: ["yoga", "chess"] };
  await site.ask("access.give", { accountId, opens, until: null });
  const bought = { accountId, kind: "payment", id: "p1" } as const;
  await site.change(({ give }) => give(bought, { courses: "yoga" }, { until: null }));
  await site.settle();
  await site.ask("access.end", { accountId, opens: { courses: "all" } });
  expect(await site.settle()).toEqual([`ended ${asha} courses/chess removed`]);
  expect(await site.has(accountId, "courses", "yoga")).toBe(true);
});

it("opens what a family has to everybody who belongs to it", async () => {
  const site = await openSite();
  const [mother, helper, stranger] = [
    await site.addAccount(asha),
    await site.addAccount("bela@home.example"),
    await site.addAccount("cara@home.example"),
  ];
  const both = { familyId: "rao", payerId: "rao" };
  await site.ask("accounts.update", { id: mother, changes: both });
  await site.ask("accounts.update", { id: helper, changes: { helpsIds: ["okafor", "rao"] } });
  const plan = { accountId: mother, kind: "subscription", id: "s1" } as const;
  await site.change(({ give }) => give(plan, { courses: "all" }, { until: null }));
  expect(await site.settle()).toEqual([`started ${asha} courses/all`]);

  const family = { collection: "families", id: "rao", opens: { courses: "yoga" } };
  await site.ask("access.share", { ...family, until: null });
  expect(await site.has(helper, "courses", "yoga")).toBe(true);
  expect(await site.has(helper, "courses", "chess")).toBe(false);
  expect(await site.has(stranger, "courses", "yoga")).toBe(false);
  const asked = { collection: "courses", limit: 100, cursor: null };
  const page = await site.ask("access.holders", asked);
  expect(page).toHaveProperty("ok.items.length", 2);
  expect(await site.ask("access.list", { accountId: mother })).toHaveProperty("ok.length", 2);

  // Her own plan ends. Yoga stays open through the family, so the site only hears of the rest.
  await site.change(({ give }) =>
    give({ ...plan, id: "s2" }, { courses: "yoga" }, { until: null }),
  );
  await site.change(({ end }) => end({ ...plan, id: "s2" }, "not_renewed"));
  expect(await site.settle()).toEqual([]);
  await site.change(({ end }) => end(plan, "not_renewed"));
  expect(await site.settle()).toEqual([`ended ${asha} courses/all not_renewed`]);
  expect(await site.has(mother, "courses", "yoga")).toBe(true);

  await site.ask("access.unshare", { ...family, opens: { courses: "all" } });
  expect(await site.has(mother, "courses", "yoga")).toBe(false);
});

const readPage = Schema.decodeUnknownSync(
  Schema.Struct({ ok: Schema.Struct({ nextCursor: Schema.String }) }),
);

it("lists each holder once, with all their reasons", async () => {
  const site = await openSite();
  const ids = [];
  for (let person = 0; person < 103; person++) {
    const accountId = await site.addAccount(`${person}@home.example`);
    ids.push(accountId);
    await site.ask("access.give", { accountId, opens: { courses: "yoga" }, until: null });
  }
  const [first = ""] = ids.toSorted();
  vi.setSystemTime(inDays(1));
  const member = { accountId: first, kind: "subscription", id: "s1" } as const;
  await site.change(({ give }) => give(member, { courses: "all" }, { until: inDays(30) }));

  const asked = { collection: "courses", limit: 100 };
  const page = await site.ask("access.holders", { ...asked, cursor: null, total: true });
  expect(page).toMatchObject({ ok: { total: 103 } });
  expect(page).toHaveProperty("ok.items.length", 100);
  expect(page).toHaveProperty("ok.items.0.grants", [
    { opens: "yoga", since: { $date: now.toISOString() }, until: null },
    {
      opens: "all",
      since: { $date: inDays(1).toISOString() },
      until: { $date: inDays(30).toISOString() },
    },
  ]);
  const { ok } = readPage(page);
  const rest = await site.ask("access.holders", { ...asked, cursor: ok.nextCursor });
  expect(rest).toHaveProperty("ok.items.length", 3);
  expect(rest).toHaveProperty("ok.nextCursor", null);
});

it("refuses what can't be right, and forgets a deleted account", async () => {
  const site = await openSite();
  const accountId = await site.addAccount(asha);
  const gift = { accountId, opens: { courses: "yoga" }, until: null };
  const refusals = [
    { ...gift, opens: {} },
    { ...gift, opens: { courses: [] } },
    { ...gift, opens: { lessons: "yoga" } },
    { ...gift, opens: { home: "all" } },
    { ...gift, until: { $date: now.toISOString() } },
  ];
  for (const wrong of refusals)
    expect(await site.ask("access.give", wrong)).toMatchObject({ refused: { code: "invalid" } });
  expect(await site.ask("access.give", { ...gift, accountId: "nobody" })).toMatchObject({
    refused: { code: "not_found" },
  });

  await site.ask("access.give", gift);
  await site.settle();
  await site.ask("accounts.delete", { id: accountId });
  // Money can arrive for somebody who has left.
  const late = { accountId, kind: "payment", id: "p1" } as const;
  await site.change(({ give }) => give(late, { courses: "yoga" }, { until: null }));
  expect(await site.settle()).toEqual([]);
  expect(await site.rows("SELECT * FROM access_grants")).toEqual([]);
  expect(await site.rows("SELECT * FROM access_told")).toEqual([]);
});
