import * as Schema from "effect/Schema";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { definition, openSite } from "../site.ts";

const now = new Date("2027-01-01T09:00:00Z");
const inDays = (days: number) => new Date(now.getTime() + days * 86_400_000);

beforeEach(() => vi.useFakeTimers({ toFake: ["Date"], now }));
afterEach(() => vi.useRealTimers());

const asha = "asha@home.example";
const bela = "bela@home.example";
const family = { collection: "families", id: "rao", opens: { courses: "yoga" } };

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

it("reports each account's expiry at its own deadline", async () => {
  const site = await openSite();
  const [first, second] = [await site.addAccount(asha), await site.addAccount(bela)];
  const give = (accountId: string, days: number) => {
    const until = { $date: inDays(days).toISOString() };
    return site.ask("access.give", { accountId, opens: { courses: "yoga" }, until });
  };
  await give(first, 1);
  await site.settle();
  await give(second, 9);
  await site.settle();
  vi.setSystemTime(inDays(1));
  expect(await site.settle()).toEqual([`ended ${asha} courses/yoga expired`]);
  vi.setSystemTime(inDays(9));
  expect(await site.settle()).toEqual([`ended ${bela} courses/yoga expired`]);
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

it("reports the end of a family gift after a personal purchase was refunded", async () => {
  const site = await openSite();
  const accountId = await site.addAccount(asha, { familyId: "rao" });
  const purchase = { accountId, kind: "payment", id: "p1" } as const;
  await site.change(({ give }) => give(purchase, family.opens, { until: null }));
  expect(await site.settle()).toEqual([`started ${asha} courses/yoga`]);

  await site.ask("access.share", { ...family, until: null });
  expect(await site.settle()).toEqual([]);
  await site.change(({ end }) => end(purchase, "refunded"));
  expect(await site.has(accountId, "courses", "yoga")).toBe(true);
  expect(await site.settle()).toEqual([]);

  await site.ask("access.unshare", family);
  expect(await site.has(accountId, "courses", "yoga")).toBe(false);
  expect(await site.settle()).toEqual([`ended ${asha} courses/yoga removed`]);
});

it("reports a family withdrawal after both personal passes expire", async () => {
  const site = await openSite();
  const accountId = await site.addAccount(asha, { familyId: "rao" });
  await site.ask("access.share", { ...family, until: null });
  const pass = { accountId, kind: "subscription", id: "s1" } as const;
  await site.change(({ give }) => give(pass, family.opens, { until: inDays(1) }));
  await site.ask("access.give", {
    accountId,
    opens: family.opens,
    until: { $date: inDays(2).toISOString() },
  });
  expect(await site.settle()).toEqual([`started ${asha} courses/yoga`]);

  for (const day of [1, 2]) {
    vi.setSystemTime(inDays(day));
    expect(await site.has(accountId, "courses", "yoga")).toBe(true);
    expect(await site.settle()).toEqual([]);
  }

  vi.setSystemTime(inDays(3));
  await site.ask("access.unshare", family);
  expect(await site.has(accountId, "courses", "yoga")).toBe(false);
  expect(await site.settle()).toEqual([`ended ${asha} courses/yoga removed`]);
});

it("keeps a purchased course open when the family loses it", async () => {
  const site = await openSite();
  const accountId = await site.addAccount(asha, { familyId: "rao" });
  const purchase = { accountId, kind: "payment", id: "p1" } as const;
  await site.settle();
  await site.ask("access.share", { ...family, until: null });
  expect(await site.settle()).toEqual([`started ${asha} courses/yoga`]);
  await site.change(({ give }) => give(purchase, family.opens, { until: null }));
  expect(await site.settle()).toEqual([]);

  await site.ask("access.unshare", family);
  expect(await site.has(accountId, "courses", "yoga")).toBe(true);
  expect(await site.settle()).toEqual([]);
  await site.change(({ end }) => end(purchase, "refunded"));
  expect(await site.settle()).toEqual([`ended ${asha} courses/yoga refunded`]);
});

it("reports a shared course once on joining and once when the last reference changes", async () => {
  const site = await openSite();
  await site.ask("access.share", { ...family, until: null });
  await site.settle();
  const id = await site.addAccount(asha);
  await site.ask("accounts.update", { id, changes: { familyId: "rao", payerId: "rao" } });
  expect(await site.has(id, "courses", "yoga")).toBe(true);
  expect(await site.settle()).toEqual([`started ${asha} courses/yoga`]);

  await site.ask("accounts.update", { id, changes: { familyId: "okafor" } });
  expect(await site.settle()).toEqual([]);
  await site.ask("accounts.update", { id, changes: { payerId: "okafor" } });
  expect(await site.has(id, "courses", "yoga")).toBe(false);
  expect(await site.settle()).toEqual([`ended ${asha} courses/yoga removed`]);
});

it("reports one course start for each of 51 members of the same family", async () => {
  const site = await openSite();
  const members = Array.from({ length: 51 }, (_, index) => `member-${index}@home.example`);
  for (const email of members) await site.addAccount(email, { familyId: family.id });
  await site.settle();

  await site.ask("access.share", { ...family, until: null });
  expect(await site.settle()).toEqual(
    members.map((email) => `started ${email} courses/yoga`).toSorted(),
  );
});

it("expires a shared course only for members of the family whose gift ran out", async () => {
  const site = await openSite();
  await site.ask("access.share", { ...family, until: { $date: inDays(1).toISOString() } });
  await site.ask("access.share", { ...family, id: "okafor", until: null });
  await site.settle();
  const first = await site.addAccount(asha, { familyId: "rao" });
  const second = await site.addAccount(bela, { familyId: "okafor" });
  expect(await site.settle()).toEqual([
    `started ${asha} courses/yoga`,
    `started ${bela} courses/yoga`,
  ]);

  vi.setSystemTime(inDays(1));
  expect(await site.has(first, "courses", "yoga")).toBe(false);
  expect(await site.has(second, "courses", "yoga")).toBe(true);
  expect(await site.settle()).toEqual([`ended ${asha} courses/yoga expired`]);
});

it("rechecks an imported member when a release removes and restores the family field", async () => {
  const site = await openSite();
  const id = await site.importPerson(asha, "rao");
  await site.settle();
  await site.ask("access.share", { ...family, until: null });
  expect(await site.settle()).toEqual([`started ${asha} courses/yoga`]);

  vi.setSystemTime(inDays(1));
  await site.release({ ...definition, accounts: { ...definition.accounts, fields: {} } });
  expect(await site.has(id, "courses", "yoga")).toBe(false);
  expect(await site.settle()).toEqual([`ended ${asha} courses/yoga removed`]);

  vi.setSystemTime(inDays(2));
  await site.activate(1);
  expect(await site.has(id, "courses", "yoga")).toBe(true);
  expect(await site.settle()).toEqual([`started ${asha} courses/yoga`]);
});

it("reports the last expiry when one comparison sees both deadlines", async () => {
  const site = await openSite();
  const accountId = await site.addAccount(asha, { familyId: "rao" });
  const subscription = { accountId, kind: "subscription", id: "s1" } as const;
  await site.change(({ give }) =>
    give(subscription, family.opens, {
      until: inDays(1),
      closesAs: "not_renewed",
    }),
  );
  await site.ask("access.share", { ...family, until: { $date: inDays(3).toISOString() } });
  expect(await site.settle()).toEqual([`started ${asha} courses/yoga`]);

  vi.setSystemTime(inDays(1));
  expect(await site.has(accountId, "courses", "yoga")).toBe(true);
  vi.setSystemTime(inDays(3));
  expect(await site.settle()).toEqual([`ended ${asha} courses/yoga expired`]);
});

it("reports a shared course only to members who could not open the whole collection", async () => {
  const site = await openSite();
  const [mother, helper, stranger] = [
    await site.addAccount(asha),
    await site.addAccount(bela),
    await site.addAccount("cara@home.example"),
  ];
  const both = { familyId: "rao", payerId: "rao" };
  await site.ask("accounts.update", { id: mother, changes: both });
  await site.ask("accounts.update", { id: helper, changes: { helpsIds: ["okafor", "rao"] } });
  const plan = { accountId: mother, kind: "subscription", id: "s1" } as const;
  await site.change(({ give }) => give(plan, { courses: "all" }, { until: null }));
  expect(await site.settle()).toEqual([`started ${asha} courses/all`]);

  await site.ask("access.share", { ...family, until: null });
  expect(await site.has(helper, "courses", "yoga")).toBe(true);
  expect(await site.has(helper, "courses", "chess")).toBe(false);
  expect(await site.has(stranger, "courses", "yoga")).toBe(false);
  const asked = { collection: "courses", limit: 100, cursor: null };
  const page = await site.ask("access.holders", asked);
  expect(page).toHaveProperty("ok.items.length", 2);
  expect(await site.ask("access.list", { accountId: mother })).toHaveProperty("ok.length", 2);

  expect(await site.settle()).toEqual([`started ${bela} courses/yoga`]);
  await site.change(({ end }) => end(plan, "not_renewed"));
  expect(await site.settle()).toEqual([`ended ${asha} courses/all not_renewed`]);
  expect(await site.has(mother, "courses", "yoga")).toBe(true);

  await site.ask("access.unshare", { ...family, opens: { courses: "all" } });
  expect(await site.has(mother, "courses", "yoga")).toBe(false);
  expect(await site.settle()).toEqual([
    `ended ${asha} courses/yoga removed`,
    `ended ${bela} courses/yoga removed`,
  ]);
});

const readPage = Schema.decodeUnknownSync(
  Schema.Struct({ ok: Schema.Struct({ nextCursor: Schema.String }) }),
);

it("lists each holder once, with all their reasons", async () => {
  const site = await openSite();
  const ids: [string, string, string] = [
    await site.addAccount(asha),
    await site.addAccount(bela),
    await site.addAccount("cara@home.example"),
  ];
  const [first, second, third] = ids.sort();
  for (const accountId of ids)
    await site.ask("access.give", { accountId, opens: { courses: "yoga" }, until: null });
  vi.setSystemTime(inDays(1));
  const member = { accountId: first, kind: "subscription", id: "s1" } as const;
  await site.change(({ give }) => give(member, { courses: "all" }, { until: inDays(30) }));

  const asked = { collection: "courses", limit: 2 };
  const page = await site.ask("access.holders", { ...asked, cursor: null, total: true });
  expect(page).toMatchObject({
    ok: { total: 3, items: [{ account: { id: first } }, { account: { id: second } }] },
  });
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
  expect(rest).toMatchObject({ ok: { items: [{ account: { id: third } }], nextCursor: null } });
});

it("refuses invalid gifts and missing recipients", async () => {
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
});

it("forgets the deleted account even if a payment arrives late", async () => {
  const site = await openSite();
  const accountId = await site.addAccount(asha, { familyId: "rao" });
  await site.ask("access.give", { accountId, opens: family.opens, until: null });
  await site.ask("access.share", { ...family, until: null });
  expect(await site.settle()).toEqual([`started ${asha} courses/yoga`]);
  await site.ask("accounts.delete", { id: accountId });
  // Money can arrive for somebody who has left.
  const late = { accountId, kind: "payment", id: "p1" } as const;
  await site.change(({ give }) => give(late, { courses: "yoga" }, { until: null }));
  expect(await site.settle()).toEqual([]);
  expect(await site.has(accountId, "courses", "yoga")).toBe(false);
  const holders = await site.ask("access.holders", {
    collection: "courses",
    limit: 2,
    cursor: null,
  });
  expect(holders).toMatchObject({ ok: { items: [] } });
});
