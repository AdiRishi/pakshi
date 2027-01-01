import { expect, it } from "vitest";

import type { Opens } from "../../src/contract/index.ts";
import { definition, inDays, openSite } from "../site.ts";

const asha = "asha@home.example";
const bela = "bela@home.example";
const family = { collection: "families", id: "rao", opens: { courses: "yoga" } };

it("keeps a purchased course open when a membership refund closes the rest", async () => {
  const site = await openSite();
  const accountId = await site.addAccount(asha);
  const bought = { accountId, kind: "payment", id: "p1" } as const;
  const member = { accountId, kind: "subscription", id: "s1" } as const;
  await site.change(({ give }) => give(bought, { courses: "yoga" }, { until: null }));
  expect(await site.settle()).toEqual([`started ${asha} courses/yoga`]);
  await site.change(({ give }) => give(member, { courses: "all" }, { until: inDays(30) }));
  expect(await site.settle()).toEqual([`started ${asha} courses/all`]);

  expect(await site.has(accountId, "courses", "chess")).toBe(true);
  await site.change(({ end }) => end(member, "refunded"));
  expect(await site.has(accountId, "courses", "yoga")).toBe(true);
  expect(await site.has(accountId, "courses", "chess")).toBe(false);
  expect(await site.settle()).toEqual([`ended ${asha} courses/all refunded`]);
});

it("reopens a refunded course for a new payment but ignores a replay of the old one", async () => {
  const site = await openSite();
  const accountId = await site.addAccount(asha);
  const first = { accountId, kind: "payment", id: "p1" } as const;
  const second = { ...first, id: "p2" };
  const opens = { courses: "yoga" };
  await site.change(({ give }) => give(first, opens, { until: null }));
  expect(await site.settle()).toEqual([`started ${asha} courses/yoga`]);

  await site.change(({ end }) => end(first, "refunded"));
  expect(await site.has(accountId, "courses", "yoga")).toBe(false);
  expect(await site.settle()).toEqual([`ended ${asha} courses/yoga refunded`]);

  await site.change(({ give }) => give(first, opens, { until: null }));
  expect(await site.has(accountId, "courses", "yoga")).toBe(false);
  expect(await site.settle()).toEqual([]);

  await site.change(({ give }) => give(second, opens, { until: null }));
  expect(await site.has(accountId, "courses", "yoga")).toBe(true);
  expect(await site.settle()).toEqual([`started ${asha} courses/yoga`]);
});

it("reports expiry when a refund arrives before the expiry notice runs", async () => {
  const site = await openSite();
  const accountId = await site.addAccount(asha);
  const payment = { accountId, kind: "payment", id: "p1" } as const;
  await site.change(({ give }) => give(payment, { courses: "yoga" }, { until: inDays(1) }));
  await site.settle();

  site.setTime(inDays(2));
  await site.change(({ end }) => end(payment, "refunded"));
  expect(await site.settle()).toEqual([`ended ${asha} courses/yoga expired`]);
});

it("keeps a membership open through grace and closes it once at the renewed deadline", async () => {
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

  site.setTime(inDays(2));
  expect(await site.has(accountId, "courses", "yoga")).toBe(false);
  expect(await site.has(accountId, "books", "maps")).toBe(true);
  expect(await site.settle()).toEqual([`ended ${asha} courses/yoga expired`]);

  await site.change(({ change }) => change(member, { until: inDays(32) }));
  expect(await site.settle()).toEqual([]);
  site.setTime(inDays(8));
  expect(await site.has(accountId, "books", "maps")).toBe(true);
  expect(await site.settle()).toEqual([]);
  site.setTime(inDays(32));
  expect(await site.has(accountId, "books", "maps")).toBe(false);
  expect(await site.settle()).toEqual([`ended ${asha} books/all expired`]);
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
  site.setTime(inDays(1));
  expect(await site.settle()).toEqual([`ended ${asha} courses/yoga expired`]);
  site.setTime(inDays(9));
  expect(await site.settle()).toEqual([`ended ${bela} courses/yoga expired`]);
});

it("removes all course gifts without revoking a purchase", async () => {
  const site = await openSite();
  const accountId = await site.addAccount(asha);
  const opens = { courses: ["yoga", "chess"] };
  await site.ask("access.give", { accountId, opens, until: null });
  const bought = { accountId, kind: "payment", id: "p1" } as const;
  await site.change(({ give }) => give(bought, { courses: "yoga" }, { until: null }));
  expect(await site.settle()).toEqual([
    `started ${asha} courses/chess`,
    `started ${asha} courses/yoga`,
  ]);
  await site.ask("access.end", { accountId, opens: { courses: "all" } });
  expect(await site.has(accountId, "courses", "chess")).toBe(false);
  expect(await site.has(accountId, "courses", "yoga")).toBe(true);
  expect(await site.settle()).toEqual([`ended ${asha} courses/chess removed`]);
});

it("keeps the expiry reason when a later withdrawal ends all remaining gifts", async () => {
  const site = await openSite();
  const accountId = await site.addAccount(asha);
  await site.ask("access.give", {
    accountId,
    opens: { courses: "yoga" },
    until: { $date: inDays(1).toISOString() },
  });
  await site.ask("access.give", { accountId, opens: { courses: "chess" }, until: null });
  await site.settle();

  site.setTime(inDays(2));
  expect(await site.has(accountId, "courses", "yoga")).toBe(false);
  await site.ask("access.end", { accountId, opens: { courses: "all" } });
  expect(await site.settle()).toEqual([
    `ended ${asha} courses/chess removed`,
    `ended ${asha} courses/yoga expired`,
  ]);
});

it("reports one removal when the last family gift ends after a refund", async () => {
  const site = await openSite({ twice: true });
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

it.each(["on time", "late"])("reports a family withdrawal when checks run %s", async (timing) => {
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

  const checks = timing === "on time" ? [1, 2] : [];
  for (const day of checks) {
    site.setTime(inDays(day));
    expect(await site.has(accountId, "courses", "yoga")).toBe(true);
    expect(await site.settle()).toEqual([]);
  }

  site.setTime(inDays(3));
  expect(await site.has(accountId, "courses", "yoga")).toBe(true);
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
  expect(await site.has(accountId, "courses", "yoga")).toBe(false);
  expect(await site.settle()).toEqual([`ended ${asha} courses/yoga refunded`]);
});

it("reports a shared course once on joining and once when the last reference changes", async () => {
  const site = await openSite();
  await site.ask("access.share", { ...family, until: null });
  const id = await site.addAccount(asha);
  expect(await site.settle()).toEqual([]);
  await site.ask("accounts.update", { id, changes: { familyId: "rao", payerId: "rao" } });
  expect(await site.has(id, "courses", "yoga")).toBe(true);
  expect(await site.settle()).toEqual([`started ${asha} courses/yoga`]);

  await site.ask("accounts.update", { id, changes: { familyId: "okafor" } });
  expect(await site.has(id, "courses", "yoga")).toBe(true);
  expect(await site.settle()).toEqual([]);
  await site.ask("accounts.update", { id, changes: { payerId: "okafor" } });
  expect(await site.has(id, "courses", "yoga")).toBe(false);
  expect(await site.settle()).toEqual([`ended ${asha} courses/yoga removed`]);
});

it("reports one start and one removal for every member of a 51-person group", async () => {
  const site = await openSite();
  const members = Array.from({ length: 51 }, (_, index) => `member-${index}@home.example`);
  for (const email of members) await site.addAccount(email, { familyId: family.id });
  const other = await site.addAccount(bela, { familyId: "okafor" });
  await site.ask("access.share", { ...family, id: "okafor", until: null });
  expect(await site.settle()).toEqual([`started ${bela} courses/yoga`]);

  await site.ask("access.share", { ...family, until: null });
  expect(await site.settle()).toEqual(
    members.map((email) => `started ${email} courses/yoga`).toSorted(),
  );

  await site.ask("access.unshare", family);
  expect(await site.has(other, "courses", "yoga")).toBe(true);
  expect(await site.settle()).toEqual(
    members.map((email) => `ended ${email} courses/yoga removed`).toSorted(),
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

  site.setTime(inDays(1));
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

  site.setTime(inDays(1));
  await site.release({ ...definition, accounts: { ...definition.accounts, fields: {} } });
  expect(await site.has(id, "courses", "yoga")).toBe(false);
  expect(await site.settle()).toEqual([`ended ${asha} courses/yoga removed`]);

  site.setTime(inDays(2));
  await site.activate(1);
  expect(await site.has(id, "courses", "yoga")).toBe(true);
  expect(await site.settle()).toEqual([`started ${asha} courses/yoga`]);
});

it("reports the later family expiry when notice of a lapsed subscription is delayed", async () => {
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

  site.setTime(inDays(1));
  expect(await site.has(accountId, "courses", "yoga")).toBe(true);
  site.setTime(inDays(3));
  expect(await site.has(accountId, "courses", "yoga")).toBe(false);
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
  const grants = await site.ask("access.list", { accountId: mother });
  expect(grants).toHaveLength(2);
  expect(grants).toContainEqual(
    expect.objectContaining({
      opens: "yoga",
      because: "gift",
      through: { collection: "families", id: "rao" },
    }),
  );
  expect(grants).toContainEqual(
    expect.objectContaining({ opens: "all", because: "subscription", through: null }),
  );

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

it("lists each holder once across pages with both family and personal grants", async () => {
  const site = await openSite();
  const ids: [string, string, string] = [
    await site.addAccount(asha, { familyId: "rao" }),
    await site.addAccount(bela, { familyId: "rao" }),
    await site.addAccount("cara@home.example", { familyId: "rao" }),
  ];
  const [first, second, third] = ids.sort();
  await site.ask("access.share", { ...family, until: null });
  site.setTime(inDays(1));
  const member = { accountId: first, kind: "subscription", id: "s1" } as const;
  await site.change(({ give }) => give(member, { courses: "all" }, { until: inDays(30) }));

  const asked = { collection: "courses", limit: 2 };
  const page = await site.ask("access.holders", { ...asked, cursor: null, total: true });
  expect(page).toMatchObject({
    total: 3,
    items: [{ account: { id: first } }, { account: { id: second } }],
  });
  expect(page.items[0]?.grants).toEqual([
    { opens: "yoga", since: { $date: "2027-01-01T09:00:00.000Z" }, until: null },
    {
      opens: "all",
      since: { $date: "2027-01-02T09:00:00.000Z" },
      until: { $date: "2027-01-31T09:00:00.000Z" },
    },
  ]);
  const rest = await site.ask("access.holders", { ...asked, cursor: page.nextCursor });
  expect(rest).toMatchObject({ items: [{ account: { id: third } }], nextCursor: null });
});

it("refuses invalid gifts and missing recipients", async () => {
  const site = await openSite();
  const accountId = await site.addAccount(asha);
  const gift = { accountId, opens: { courses: "yoga" }, until: null };
  const give = (opens: Opens) => site.ask("access.give", { ...gift, opens });
  const invalid = { code: "invalid" };
  await expect(give({})).rejects.toMatchObject(invalid);
  await expect(give({ courses: [] })).rejects.toMatchObject(invalid);
  await expect(give({ lessons: "yoga" })).rejects.toMatchObject(invalid);
  await expect(give({ home: "all" })).rejects.toMatchObject(invalid);
  const until = { $date: inDays(0).toISOString() };
  await expect(site.ask("access.give", { ...gift, until })).rejects.toMatchObject(invalid);
  await expect(site.ask("access.give", { ...gift, accountId: "nobody" })).rejects.toMatchObject({
    code: "not_found",
  });
});

it("forgets the deleted account even if a payment arrives late", async () => {
  const site = await openSite();
  const accountId = await site.addAccount(asha, { familyId: "rao" });
  await site.ask("access.give", { accountId, opens: family.opens, until: null });
  await site.ask("access.share", { ...family, until: null });
  expect(await site.settle()).toEqual([`started ${asha} courses/yoga`]);
  await site.ask("accounts.delete", { id: accountId });
  const late = { accountId, kind: "payment", id: "p1" } as const;
  await site.change(({ give }) => give(late, { courses: "yoga" }, { until: null }));
  expect(await site.settle()).toEqual([]);
  expect(await site.has(accountId, "courses", "yoga")).toBe(false);
  const holders = await site.ask("access.holders", {
    collection: "courses",
    limit: 2,
    cursor: null,
  });
  expect(holders.items).toEqual([]);
});
