import { accounts } from "@repo/accounts/contract";
import { tell } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import { assert, expect, it } from "vitest";

import { ProviderUnclear } from "../../src/provider/index.ts";
import { browserOf, checkBooks, createRecord, listOf, notify, sorted } from "../people.ts";
import { day, money, openSite, type TestSite } from "../site.ts";
import { at, club, gold, silver } from "../subscriptions.ts";

const email = "asha@home.example";
const booksAgree = async (site: TestSite) => {
  const { bank, ours } = await checkBooks(site);
  expect(ours).toEqual(bank);
  expect(site.failures).toEqual([]);
};

/** `site.payments.refund(target, options)`, as the SDK sends it. */
async function refund(
  site: TestSite,
  target: string | { [collection: string]: string },
  { amount, keep, once }: { amount?: number; keep?: boolean; once?: string } = {},
) {
  await site.call("payments.refund", {
    payment: target instanceof Object ? null : target,
    record: target instanceof Object ? target : null,
    amount: amount === undefined ? null : money(amount),
    keep: keep ?? null,
    once: once ?? null,
  });
  await site.settleDown();
}
const wentBack = async (site: TestSite) =>
  (await site.bank.refunds()).map(({ minorUnits }) => minorUnits);
const eventsOf = (site: TestSite) => site.events.map(({ name }) => name);

async function bookStay(site: TestSite) {
  const guest = browserOf(site, null, "guest-1");
  const deposit = await guest.buy({
    creates: { stays: [{ name: "Asha" }] },
    amount: 5000,
    title: "Deposit",
    email,
  });
  const [stay] = await listOf(site, "stays");
  const id = stay?.id ?? "";
  await site.advance(day);
  const rest = await guest.buy({
    title: "The rest",
    for: { stays: id },
    once: "rest",
    amount: 15_000,
    email,
  });
  return { guest, deposit, rest, stay: id };
}

it("keeps a refused subscription refund pending for the buyer until the provider confirms it", async () => {
  const site = await openSite();
  const buyer = browserOf(site, "asha");
  const id = await buyer.buy(club);
  const [plan] = await buyer.plans();
  assert(plan);
  const history = async () => {
    const sections = await site.during(
      tell(accounts, "section", { account: "asha", language: "en-GB" }),
    );
    return [
      (await buyer.get(plan.manageUrl)).text,
      sections
        .flat()
        .map(({ text }) => text)
        .join(""),
    ];
  };
  await site.bank.feel({ refunds: "refused" });
  await refund(site, id);
  expect(await site.has("asha", "videos")).toBe(false);
  const pending = await site.staff("money.payment", { id });
  expect(pending).toMatchObject({
    goingBack: money(1200),
    confirmed: money(0),
    transfers: [],
  });
  for (const page of await history()) {
    expect(page).not.toContain("£12.00 went back");
    expect(page).toContain("£12.00 refund pending");
  }
  expect(await buyer.payment(id)).toMatchObject({ goingBack: money(1200), confirmed: money(0) });
  const [decision] = pending.approvals;
  assert(decision);
  const notices = () => site.events.filter(({ name }) => name.startsWith("refund."));
  const part = { approval: decision.id, payment: { id }, amount: money(1200) };
  expect(notices()).toMatchObject([{ name: "refund.approved", event: part }]);

  await site.bank.feel({ refunds: "done" });
  await site.advance(day);
  const [sent] = await site.bank.refunds();
  assert(sent);
  await notify(site, { id: sent.id });
  await notify(site, { id: sent.id });
  await site.settleDown();
  expect(notices()).toMatchObject([
    { name: "refund.approved", event: part },
    {
      name: "refund.succeeded",
      event: { ...part, reference: sent.id, at: { $date: new Date(sent.at).toISOString() } },
    },
  ]);
  expect(await buyer.payment(id)).toMatchObject({ goingBack: money(0), confirmed: money(1200) });
  for (const page of await history()) {
    expect(page).toContain("£12.00 went back");
    expect(page).not.toContain("refund pending");
  }
});

it("tells the site once whose free booking was cancelled", async () => {
  const site = await openSite();
  const { id } = await browserOf(site, "asha").start({
    title: "A free weekend stay",
    amount: 0,
    creates: { stays: [{ name: "Asha" }] },
  });
  await site.settleDown();
  await refund(site, id);
  await refund(site, id);
  expect(await site.staff("money.payment", { id })).toMatchObject({
    approvals: [{ amount: money(0), parts: [] }],
    transfers: [],
    refunds: [],
  });
  expect(await wentBack(site)).toEqual([]);
  expect(eventsOf(site)).not.toContain("refund.succeeded");
  expect(site.events.filter(({ name }) => name === "refund.approved")).toMatchObject([
    {
      event: {
        payment: { id, source: "site", status: "refunded", refunded: money(0) },
        amount: money(0),
        removed: { stays: [{ name: "Asha" }] },
      },
    },
  ]);
});

it("cancels a record once: its place, its bills and all of its money", async () => {
  const site = await openSite();
  const { guest, deposit, rest, stay } = await bookStay(site);
  await createRecord(site, "meals", { stayId: stay });
  const open = await guest.start({ for: { stays: stay }, once: "sauna", amount: 800, email });
  await Promise.all([refund(site, { stays: stay }), refund(site, { stays: stay })]);
  await refund(site, { stays: stay });
  expect(sorted(await wentBack(site))).toEqual([5000, 15_000]);
  const { approvals } = await site.staff("money.payment", { id: deposit });
  expect(approvals).toMatchObject([{ id: expect.any(String), amount: money(20_000) }]);
  expect((await site.staff("money.payment", { id: rest })).approvals).toEqual(approvals);
  expect(await listOf(site, "stays")).toEqual([]);
  expect(await listOf(site, "meals")).toEqual([]);
  expect(await guest.payment(deposit)).toMatchObject({ status: "refunded" });
  expect(await guest.payment(rest)).toMatchObject({ status: "refunded" });
  expect((await guest.get(open.url)).text).toContain("This payment was cancelled");
  const refunds = site.events.filter(({ name }) => name === "refund.approved");
  expect(refunds).toHaveLength(2);
  const removed = refunds.map(({ event }) => event["removed"]);
  expect(removed).toContainEqual({});
  expect(removed).toContainEqual(
    expect.objectContaining({ stays: [expect.objectContaining({ id: stay })] }),
  );
  expect(
    site.emails.filter(({ subject }) => subject.startsWith("Your money goes back")),
  ).toHaveLength(2);
  await booksAgree(site);
  await expect(refund(site, { stays: "never" })).rejects.toMatchObject({ code: "not_found" });
});

it("gives back a part once, from the newest payment first", async () => {
  const site = await openSite();
  const { guest, deposit, rest, stay } = await bookStay(site);
  const shower = { amount: 2000, keep: true, once: "shower" };
  await refund(site, { stays: stay }, shower);
  await refund(site, { stays: stay }, shower);
  await expect(refund(site, { stays: stay }, { ...shower, amount: 2500 })).rejects.toMatchObject({
    code: "invalid",
  });
  expect(await wentBack(site)).toEqual([2000]);
  expect(await guest.payment(rest)).toMatchObject({ status: "paid", refunded: money(2000) });
  await expect(
    refund(site, { stays: stay }, { amount: 18_001, keep: false }),
  ).rejects.toMatchObject({ code: "invalid" });
  expect(await listOf(site, "stays")).toHaveLength(1);

  await refund(site, { stays: stay }, { amount: 14_000, keep: false });
  await refund(site, { stays: stay }, { amount: 14_000, keep: false });
  expect(await wentBack(site)).toEqual([2000, 13_000, 1000]);
  expect(await listOf(site, "stays")).toEqual([]);
  expect(await guest.payment(deposit)).toMatchObject({ status: "paid", refunded: money(1000) });
  await booksAgree(site);
});

it("holds a restored payment when retry lookup fails and refunds a new sale normally", async () => {
  let available = false;
  const site = await openSite({
    bankIs: (bank) => ({
      lookRefund: (asked) =>
        available
          ? bank.lookRefund(asked)
          : Effect.fail(new ProviderUnclear({ message: "No response", keyRefused: false })),
    }),
  });
  const buyer = browserOf(site, "asha");
  const earlier = await buyer.buy({ amount: 1200 });
  const restore = await site.backUp();
  await restore();
  await refund(site, earlier, { amount: 300, once: "late" });
  expect(await wentBack(site)).toEqual([]);
  await site.advance(day / 24);
  const newer = await buyer.buy({ amount: 900 });
  await refund(site, newer, { amount: 200, once: "late" });
  expect(await wentBack(site)).toEqual([200]);
  available = true;
  await site.advance(day);
  expect(await wentBack(site)).toEqual([200, 300]);
});

it("requires verification when the backup lost a returned bank refund", async () => {
  const site = await openSite();
  const buyer = browserOf(site, "asha");
  const id = await buyer.buy({ amount: 1200 });
  const restore = await site.backUp();
  const request = { amount: 300, once: "late" };
  await site.bank.feel({ refunds: "bounce" });
  await refund(site, id, request);
  await restore();
  await site.bank.feel({ refunds: "done" });
  await refund(site, id, request);
  const [held] = await site.staff("money.alerts", {});
  assert(held?.refund);
  expect(held).toMatchObject({ canTryAgain: false, canSolve: false });
  await expect(site.staff("money.refund_again", { refund: held.refund })).rejects.toMatchObject({
    code: "condition",
  });
  await site.advance(day);
  expect(await site.bank.refunds()).toMatchObject([{ minorUnits: 300, fails: true }]);
});

it("waits for both bank transfers to confirm one booking refund after a restore", async () => {
  let allVisible = false;
  const site = await openSite({
    bankIs: (bank) => ({
      history: null,
      takenBack: (payment) =>
        Effect.map(bank.takenBack(payment), (entries) =>
          entries.filter((entry) => allVisible || entry.amount.minorUnits === 15_000),
        ),
    }),
  });
  const { guest, stay, deposit, rest } = await bookStay(site);
  const record = { stays: stay };
  const [first, second] = await site.bank.payments();
  assert(first && second);
  const request = { amount: 16_500, keep: true, once: "heating" };
  const restore = await site.backUp();
  await refund(site, record, request);
  await restore();
  await expect(refund(site, record, request)).rejects.toMatchObject({ code: "condition" });
  expect(await wentBack(site)).toEqual([15_000, 1500]);
  allVisible = true;
  await refund(site, record, request);
  await expect(refund(site, record, { ...request, amount: 15_000 })).rejects.toMatchObject({
    code: "invalid",
  });
  await site.advance(day);
  expect(await site.bank.refunds()).toMatchObject([
    { payment: second.reference, minorUnits: 15_000, currency: "GBP" },
    { payment: first.reference, minorUnits: 1500, currency: "GBP" },
  ]);
  expect(await guest.payment(deposit)).toMatchObject({
    amount: money(5000),
    refunded: money(1500),
  });
  expect(await guest.payment(rest)).toMatchObject({
    amount: money(15_000),
    refunded: money(15_000),
  });
  expect(await listOf(site, "stays")).toMatchObject([{ id: stay }]);
});

it("finds both transfers after a refund used the last credit from a previous plan", async () => {
  const site = await openSite();
  const buyer = browserOf(site, "asha");
  const first = await buyer.buy(silver);
  await site.advanceTo(at("2027-03-25T21:00"));
  const upgrade = await buyer.buy(gold);
  await refund(site, first, { amount: 601, once: "first" });
  const restore = await site.backUp();
  const request = { amount: 1497, once: "upgrade" };
  await refund(site, upgrade, request);
  const original = await site.staff("money.payment", { id: first });
  const changed = await site.staff("money.payment", { id: upgrade });
  const [credit] = changed.approvals;
  assert(credit);
  expect(original.approvals).toContainEqual(credit);
  expect(credit.amount).toEqual(money(1497));
  expect(credit.parts).toEqual(
    expect.arrayContaining([
      { payment: upgrade, source: first, attempt: original.attempts[0]?.id, amount: money(599) },
      { payment: upgrade, source: upgrade, attempt: changed.attempts[0]?.id, amount: money(898) },
    ]),
  );
  const moved = { approval: credit.id, payment: upgrade, source: first, amount: money(599) };
  expect(changed.transfers).toContainEqual(
    expect.objectContaining({ ...moved, attempt: original.attempts[0]?.id }),
  );
  expect(original.transfers).toContainEqual(expect.objectContaining(moved));
  await restore();
  await refund(site, upgrade, request);
  expect(sorted(await wentBack(site))).toEqual([599, 601, 898]);
  expect(await buyer.payment(first)).toMatchObject({ refunded: money(1200) });
  expect(await buyer.payment(upgrade)).toMatchObject({ refunded: money(898) });
  expect(await buyer.plans()).toMatchObject([{ title: "Gold" }]);
});

it("accepts only the original money and membership decision on a refund retry", async () => {
  const site = await openSite();
  const buyer = browserOf(site, "asha");
  const payment = await buyer.buy(club);
  const request = { payment, record: null, amount: money(300), keep: null, once: "late" };
  await site.call("payments.refund", request);
  await site.call("payments.refund", { ...request, keep: true });
  await site.settleDown();
  await expect(
    site.call("payments.refund", { ...request, amount: money(300, "INR") }),
  ).rejects.toMatchObject({ code: "invalid" });
  await expect(site.call("payments.refund", { ...request, keep: false })).rejects.toMatchObject({
    code: "invalid",
  });
  await site.call("payments.refund", request);
  await site.settleDown();
  expect(await wentBack(site)).toEqual([300]);
  expect(await buyer.payment(payment)).toMatchObject({ amount: money(1200), refunded: money(300) });
  expect(await buyer.plans()).toMatchObject([{ title: "The club", amount: money(1200) }]);
  expect(await site.has("asha", "videos")).toBe(true);
  expect(site.events.filter(({ name }) => name === "refund.approved")).toMatchObject([
    { event: { amount: money(300) } },
  ]);
});

it("remembers a whole refund and its access decision across a restore", async () => {
  const site = await openSite();
  const buyer = browserOf(site, "asha");
  const payment = await buyer.buy({ amount: 1200, opens: { courses: "ragas" } });
  const request = { payment, record: null, amount: null, keep: true, once: "course" };
  await site.call("payments.refund", request);
  await site.settleDown();
  const { approvals, transfers } = await site.staff("money.payment", { id: payment });
  expect(approvals).toMatchObject([{ id: expect.any(String), amount: money(1200), keep: true }]);
  expect(transfers).toMatchObject([{ approval: approvals[0]?.id, amount: money(1200) }]);
  const restore = await site.backUp();
  await restore();
  await site.call("payments.refund", request);
  expect(await site.staff("money.payment", { id: payment })).toMatchObject({
    approvals,
    transfers,
  });
  await expect(site.call("payments.refund", { ...request, keep: false })).rejects.toMatchObject({
    code: "invalid",
  });
  await expect(
    site.call("payments.refund", { ...request, amount: money(1200) }),
  ).rejects.toMatchObject({ code: "invalid" });
  await site.advance(day);
  expect(await wentBack(site)).toEqual([1200]);
  expect(await site.has("asha", "courses", "ragas")).toBe(true);
});

it("ends the access that a payment gave, or only gives back the money", async () => {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  const kept = await asha.buy({ opens: { courses: "ragas" } });
  const ended = await asha.buy({ opens: { courses: "talas" } });
  await refund(site, kept, { keep: true });
  await refund(site, ended);
  expect(await site.has("asha", "courses", "ragas")).toBe(true);
  expect(await site.has("asha", "courses", "talas")).toBe(false);
  expect(await asha.payment(kept)).toMatchObject({ status: "refunded" });
  await booksAgree(site);
});

it("gives back one month of a locker, and refuses if a repair would go back with it", async () => {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  await asha.buy({
    title: "A locker",
    every: "month",
    amount: 500,
    creates: { lockers: [{ number: 4 }] },
  });
  await site.advance(32 * day);
  const [locker] = await listOf(site, "lockers");
  const record = { lockers: locker?.id ?? "" };
  await asha.buy({ for: record, once: "lock", amount: 300 });
  const [april, may] = await site.call("payments.list", { record });
  await expect(refund(site, may?.id ?? "")).rejects.toMatchObject({
    code: "invalid",
    fix: expect.stringContaining("refund(record)"),
  });
  await refund(site, april?.id ?? "");
  expect(await listOf(site, "lockers")).toHaveLength(1);
  expect(await asha.plans()).toHaveLength(1);
  await refund(site, record);
  expect(sorted(await wentBack(site))).toEqual([300, 500, 500]);
  expect(await asha.plans()).toEqual([]);
  expect(eventsOf(site).filter((name) => name === "subscription.ended")).toHaveLength(1);
  expect(site.events.find(({ name }) => name === "subscription.ended")?.event).toMatchObject({
    removed: { lockers: [{ number: 4 }] },
  });
  await booksAgree(site);
});

/** What staff press in Studio, with what they see there. */
async function decide(site: TestSite, payment: string, minorUnits: number, keep: boolean) {
  const { seen, left } = await site.staff("money.prepare_refund", { payment, left: null });
  const request = { payment, amount: money(minorUnits), keep, left, seen, once: "the-dialog" };
  await site.staff("money.refund", request);
  await site.settleDown();
  return request;
}

it("recovers a staff cancellation even when no money went back", async () => {
  const site = await openSite();
  const { deposit } = await bookStay(site);
  const request = await decide(site, deposit, 0, false);
  await site.staff("money.refund", request);
  const review = await site.staff("money.prepare_refund", {
    payment: deposit,
    once: request.once,
    left: null,
  });
  expect(review.given).toEqual(money(0));
  await expect(
    site.staff("money.refund", { ...request, amount: money(500), seen: review.seen }),
  ).rejects.toMatchObject({ code: "invalid" });
  await site.settleDown();
  expect(await listOf(site, "stays")).toEqual([]);
  expect(await wentBack(site)).toEqual([]);
});

it.each([
  ["dispute", 0, [5000]],
  ["dispute", 15_000, [5000, 15_000]],
  ["refund", 0, [5000]],
] as const)(
  "cancels nothing after a %s from outside, until staff do that and give back %i",
  async (why, givesBack, amounts) => {
    const site = await openSite();
    const { guest, deposit, rest } = await bookStay(site);
    const [first] = await site.bank.payments();
    await site.bank.takeBack(first?.reference ?? "", why, 5000);
    await site.advance(day / 12);
    expect(await listOf(site, "stays")).toHaveLength(1);
    expect(await wentBack(site)).toEqual([5000]);
    expect(await guest.payment(deposit)).toMatchObject({ refunded: money(5000) });
    expect(await guest.payment(rest)).toMatchObject({ status: "paid", refunded: null });
    const refunded = () => site.events.filter(({ name }) => name === "refund.approved");
    const atBank =
      why === "dispute"
        ? []
        : [
            {
              event: {
                payment: { id: deposit, refunded: money(5000) },
                amount: money(5000),
                removed: {},
              },
            },
          ];
    expect(refunded()).toMatchObject(atBank);
    expect(await site.staff("money.alerts", {})).toMatchObject([
      { payment: deposit, wantsDecision: true, words: expect.stringContaining("£50.00") },
    ]);
    await booksAgree(site);

    await decide(site, deposit, givesBack, false);
    expect(await listOf(site, "stays")).toEqual([]);
    expect(sorted(await wentBack(site))).toEqual(amounts);
    const byStaff =
      givesBack > 0
        ? [{ event: { amount: money(15_000), removed: { stays: [{ name: "Asha" }] } } }]
        : [];
    expect(refunded()).toMatchObject([...atBank, ...byStaff]);
    expect(await site.staff("money.alerts", {})).toEqual([]);
    await booksAgree(site);
  },
);

it("charges nothing for a membership whose money was taken back, until staff leave it", async () => {
  const site = await openSite();
  const [asha, ben] = [browserOf(site, "asha"), browserOf(site, "ben")];
  const club = { title: "The club", every: "month", opens: { videos: "all" } } as const;
  const first = await asha.buy(club);
  await ben.buy(club);
  for (const { reference } of await site.bank.payments())
    await site.bank.takeBack(reference, "dispute", 1000);
  await site.advance(day / 12);
  expect(await site.has("asha", "videos")).toBe(true);
  await site.advance(45 * day);
  // A month of it has passed that nobody has paid, and it goes on.
  expect(await site.has("asha", "videos")).toBe(true);
  expect(
    await site.staff("money.memberships", { search: "asha", show: "running", cursor: null }),
  ).toMatchObject({ items: [{ state: "paused" }] });
  expect(site.emails.filter(({ subject }) => subject.startsWith("Time to pay"))).toEqual([]);
  expect(await site.bank.charges()).toEqual([]);

  await site.staff("money.solved", { about: await alertAbout(site, first) });
  expect((await site.staff("money.payment", { id: first })).story.at(-1)).toMatchObject({
    words: "Mira left it as it is.",
  });
  await site.advance(day);
  expect(await site.bank.charges()).toHaveLength(1);
  expect(await asha.plans()).toMatchObject([
    { paidUntil: { $date: expect.stringMatching(/^2027-05-24/u) } },
  ]);
  expect(await site.has("asha", "videos")).toBe(true);
});

it("leaves a sale and a membership as they were once the owner has won the dispute", async () => {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  const silver = {
    title: "Silver",
    every: "month",
    opens: { videos: "all" },
    amount: 1200,
  } as const;
  const first = await asha.buy(silver);
  await site.advance(day);
  const both = { videos: "all", workshops: "all" };
  const second = await asha.buy({ ...silver, title: "Gold", opens: both, amount: 3000 });
  const left = async (id: string) => (await site.staff("money.payment", { id })).left;
  const before = await left(second);
  const [paid] = await site.bank.payments();
  await site.bank.takeBack(paid?.reference ?? "", "dispute", 1200);
  await site.advance(day / 12);
  expect(await left(second)).not.toEqual(before);
  const [dispute] = await site.bank.refunds();
  const decideFor = async (who: "won" | "lost") => {
    await site.bank.decide(dispute?.id ?? "", who);
    await site.advance(day / 12);
  };
  const all = { from: null, until: null, accountId: null, cursor: null };

  await decideFor("won");
  expect(await asha.payment(first)).toMatchObject({ status: "paid", refunded: null });
  expect((await site.call("payments.all", all)).items).toMatchObject([
    { id: first, refunds: [] },
    { id: second, refunds: [] },
  ]);
  // A part of it had become credit for the bigger plan, and is there again.
  expect(await left(second)).toEqual(before);
  await booksAgree(site);
  expect(await asha.plans()).toMatchObject([{ title: "Gold", renewal: "automatic" }]);
  expect(await site.staff("money.alerts", {})).toEqual([]);

  // The buyer's bank appeals weeks later, and no notice of it arrives.
  await site.advance(20 * day);
  await decideFor("lost");
  expect(await asha.payment(first)).toMatchObject({ status: "refunded" });
  expect(await site.staff("money.alerts", {})).toHaveLength(1);
  await booksAgree(site);
});

it("sends a refund after all if the owner wins the dispute that stood for it", async () => {
  const site = await openSite();
  const id = await browserOf(site, null, "guest-1").buy({ ...booking, amount: 10_000, email });
  await site.bank.feel({ refunds: "refused" });
  await refund(site, id);
  const [paid] = await site.bank.payments();
  await site.bank.takeBack(paid?.reference ?? "", "dispute", 10_000);
  await site.advance(day / 12);
  expect(await site.staff("money.alerts", {})).toEqual([]);

  const [dispute] = await site.bank.refunds();
  const before = await site.staff("money.payment", { id });
  expect(before.transfers).toEqual([]);
  expect(eventsOf(site)).not.toContain("refund.succeeded");
  await site.bank.decide(dispute?.id ?? "", "won");
  await site.advance(day / 12);
  // The booking is cancelled, and the buyer has nothing back.
  expect(await site.staff("money.alerts", {})).toMatchObject([
    { payment: id, words: expect.stringContaining("£100.00 couldn't go back") },
  ]);
  await site.bank.feel({ refunds: "done" });
  await site.advance(day / 12);
  expect(await site.bank.refunds()).toMatchObject([{ decided: "won" }, { minorUnits: 10_000 }]);
  const [, sent] = await site.bank.refunds();
  expect(await site.staff("money.payment", { id })).toMatchObject({
    approvals: before.approvals,
    transfers: [{ approval: before.approvals[0]?.id, reference: sent?.id, amount: money(10_000) }],
  });
  expect(await site.staff("money.alerts", {})).toEqual([]);
  await booksAgree(site);
});

it("still asks about a won dispute when staff retry an earlier cancellation", async () => {
  const site = await openSite();
  const id = await browserOf(site, null, "guest-1").buy({ ...booking, amount: 10_000, email });
  const [paid] = await site.bank.payments();
  const reference = paid?.reference ?? "";
  await site.bank.takeBack(reference, "dispute", 4000);
  await site.bank.takeBack(reference, "refund", 1000);
  await site.advance(day / 12);
  const cancellation = await decide(site, id, 5000, false);
  const [dispute] = await site.bank.refunds();
  await site.bank.decide(dispute?.id ?? "", "won");
  await site.advance(day / 12);
  await site.staff("money.refund", cancellation);
  expect(await site.staff("money.alerts", {})).toMatchObject([
    { payment: id, wantsDecision: true, words: expect.stringContaining("you have £40.00 again") },
  ]);
  await booksAgree(site);
});

async function disputedMembership() {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  const payment = await asha.buy({ title: "The club", every: "month", opens: { videos: "all" } });
  const [paid] = await site.bank.payments();
  assert.isDefined(paid);
  await site.bank.takeBack(paid.reference, "dispute", 300);
  await site.advance(day / 12);
  const [dispute] = await site.staff("money.alerts", {});
  assert.isDefined(dispute);
  return { site, payment, reference: paid.reference, dispute };
}

it("keeps a dispute open and renewal paused after a partial staff refund", async () => {
  const { site, payment, dispute } = await disputedMembership();
  await decide(site, payment, 100, true);
  expect(sorted(await wentBack(site))).toEqual([100, 300]);
  expect.soft(await site.staff("money.alerts", {})).toEqual([dispute]);
  await site.advance(40 * day);
  expect.soft(await site.bank.charges()).toEqual([]);

  await site.staff("money.solved", { about: dispute.about });
  await site.advance(day);
  expect(await site.staff("money.alerts", {})).toEqual([]);
  expect(await site.bank.charges()).toMatchObject([{ minorUnits: 1000, currency: "GBP" }]);
});

it("resumes renewal when staff refund the entire balance and keep the membership", async () => {
  const { site, payment } = await disputedMembership();
  await decide(site, payment, 700, true);
  expect(sorted(await wentBack(site))).toEqual([300, 700]);
  expect(await site.staff("money.alerts", {})).toEqual([]);
  await site.advance(40 * day);
  expect(await site.bank.charges()).toMatchObject([{ minorUnits: 1000, currency: "GBP" }]);
});

async function membershipWithDisputeAndRefund() {
  const { site, reference, dispute } = await disputedMembership();
  await site.bank.takeBack(reference, "refund", 200);
  await site.advance(day / 12);
  return { site, dispute };
}

it("keeps renewal paused when staff resolve the refund but leave the dispute open", async () => {
  const { site, dispute } = await membershipWithDisputeAndRefund();
  const alerts = await site.staff("money.alerts", {});
  const returned = alerts.find(({ about }) => about !== dispute.about);
  assert.isDefined(returned);
  await site.staff("money.solved", { about: returned.about });
  expect.soft(await site.staff("money.alerts", {})).toEqual([dispute]);

  await site.advance(40 * day);
  const memberships = () =>
    site.staff("money.memberships", { search: "asha", show: "running", cursor: null });
  expect.soft(await memberships()).toMatchObject({ items: [{ state: "paused" }] });
  expect.soft(await site.bank.charges()).toEqual([]);

  await site.staff("money.solved", { about: dispute.about });
  await site.advance(day);
  expect(await site.staff("money.alerts", {})).toEqual([]);
  expect(await memberships()).toMatchObject({ items: [{ state: "active" }] });
  expect(await site.bank.charges()).toMatchObject([{ minorUnits: 1000, currency: "GBP" }]);
});

it("goes on waiting for one decision when a dispute about the same payment is won", async () => {
  const { site } = await membershipWithDisputeAndRefund();
  const [dispute] = await site.bank.refunds();
  await site.bank.decide(dispute?.id ?? "", "won");
  await site.advance(40 * day);
  expect(await site.staff("money.alerts", {})).toMatchObject([
    { words: expect.stringContaining("gave £2.00 back") },
  ]);
  expect(await site.bank.charges()).toEqual([]);
});

it("keeps a current dispute actionable when staff dismiss an unreadable historical alert", async () => {
  const { site, dispute } = await disputedMembership();
  await site.rows(
    `INSERT INTO payments_attention (about, alert, at) VALUES ('old', '{"_tag":"old"}', 1)`,
  );
  expect(await site.staff("money.alerts", {})).toEqual(
    expect.arrayContaining([dispute, expect.objectContaining({ about: "old", canSolve: true })]),
  );
  await site.staff("money.solved", { about: "old" });
  expect(await site.staff("money.alerts", {})).toEqual([dispute]);
});
const booking = { creates: { bookings: [{ day: "2027-04-01" }] } };
const alertAbout = async (site: TestSite, payment: string) =>
  (await site.staff("money.alerts", {})).find((alert) => alert.payment === payment)?.about ?? "";

it.each([
  ["won", "won", /for you.*£10\.00/u, ["10.00", "-10.00", "10.00"]],
  ["lost", "done", /for the buyer.*£10\.00/u, ["10.00", "-10.00"]],
] as const)(
  "closes the books of a dispute that the owner %s",
  async (decided, state, words, amounts) => {
    const site = await openSite();
    const id = await browserOf(site, null, "guest-1").buy({ title: "A gift", email });
    const [paid] = await site.bank.payments();
    await site.bank.takeBack(paid?.reference ?? "", "dispute", 1000);
    await site.advance(day / 12);
    expect(await site.staff("money.alerts", {})).toHaveLength(1);

    // Weeks later, and the notice about it never arrives.
    await site.advance(40 * day);
    const [dispute] = await site.bank.refunds();
    await site.bank.decide(dispute?.id ?? "", decided);
    await site.advance(day / 12);
    expect(await site.staff("money.alerts", {})).toHaveLength(decided === "won" ? 0 : 1);
    expect(await site.staff("money.payment", { id })).toMatchObject({
      retained: money(decided === "won" ? 1000 : 0),
      refunds: [{ state, amount: money(1000), why: expect.stringMatching(words) }],
      story: [
        { words: expect.stringContaining("wants to pay") },
        { words: expect.stringContaining("arrived") },
        { words: expect.stringContaining("asked their bank") },
        { words: expect.stringMatching(words) },
      ],
    });
    const file = await site.staff("money.export", { from: 0, until: site.now() + day, by: "sale" });
    const lines = file.csv.trim().split("\r\n").slice(1);
    expect(lines.map((line) => line.split(",")[2])).toEqual(amounts);
  },
);

it("writes down what staff give back in the provider's dashboard", async () => {
  const site = await openSite();
  const { guest, rest } = await bookStay(site);
  const paid = (await site.bank.payments()).find(({ minorUnits }) => minorUnits === 15_000);
  await site.bank.takeBack(paid?.reference ?? "", "refund", 1000);
  await site.advance(day / 12);
  expect(await guest.payment(rest)).toMatchObject({ status: "paid", refunded: money(1000) });
  expect(await listOf(site, "stays")).toHaveLength(1);
  expect(await site.staff("money.alerts", {})).toMatchObject([
    { payment: rest, words: expect.stringContaining("gave £10.00 back at Pretend") },
  ]);
  await booksAgree(site);
});

it("tries again when a bank refuses, and tells staff", async () => {
  const site = await openSite();
  const guest = browserOf(site, null, "guest-1");
  const id = await guest.buy({ title: "A gift", email });
  await site.bank.feel({ refunds: "bounce" });
  await refund(site, id);
  expect(await guest.payment(id)).toMatchObject({ status: "refunded" });
  expect(await site.staff("money.alerts", {})).toMatchObject([
    { payment: id, words: expect.stringContaining("Pakshi tries again") },
  ]);
  await site.bank.feel({ refunds: "done" });
  await site.advance(day / 12);
  expect((await site.bank.refunds()).filter(({ fails }) => !fails)).toMatchObject([
    { minorUnits: 1000 },
  ]);
  expect(await site.staff("money.alerts", {})).toEqual([]);
  await booksAgree(site);
});

/** What the bookkeeper's file and the site's own reports say that went back. */
async function reported(site: TestSite) {
  const { csv } = await site.staff("money.export", {
    from: 0,
    until: site.now() + day,
    by: "sale",
  });
  const all = { from: null, until: null, accountId: null, cursor: null };
  const { items } = await site.call("payments.all", all);
  const refunds = items.flatMap((payment) => payment.refunds.map(({ amount }) => amount));
  return { file: [...csv.matchAll(/,refund,-([\d.]+)/gu)].map(([, sum]) => sum), refunds };
}

it.each([
  ["while Pakshi still tries", 2000, 0],
  ["after Pakshi has given up", 10_000, 8],
])("gives money back once if staff do it at the provider %s", async (_, amount, days) => {
  const site = await openSite();
  const guest = browserOf(site, null, "guest-1");
  const id = await guest.buy({ title: "A gift", amount: 10_000, email });
  await site.bank.feel({ refunds: "refused" });
  await refund(site, id, { amount, keep: true, once: "sorry" });
  await site.advance(days * day);
  expect(await reported(site)).toEqual({ file: [], refunds: [] });

  await site.bank.feel({ refunds: "done" });
  const [paid] = await site.bank.payments();
  await site.bank.takeBack(paid?.reference ?? "", "refund", amount);
  await site.advance(4 * day);
  const [sent] = await site.bank.refunds();
  assert(sent);
  await notify(site, { id: sent.id });
  await site.settleDown();
  const { approvals, transfers } = await site.staff("money.payment", { id });
  const [decision] = approvals;
  assert(decision);
  const transfer = { approval: decision.id, reference: sent.id, amount: money(amount) };
  expect(site.events.filter(({ name }) => name === "refund.succeeded")).toMatchObject([
    { event: { ...transfer, payment: { id }, at: { $date: new Date(sent.at).toISOString() } } },
  ]);
  expect(transfers).toMatchObject([{ ...transfer, at: sent.at }]);
  expect(await wentBack(site)).toEqual([amount]);
  expect(await guest.payment(id)).toMatchObject({ refunded: money(amount) });
  expect(await reported(site)).toEqual({
    file: [(amount / 100).toFixed(2)],
    refunds: [money(amount)],
  });
  expect(await site.staff("money.alerts", {})).toEqual([]);
  await booksAgree(site);
});

it("reports each approved share of one dashboard transfer and leaves the rest pending", async () => {
  const { site, id } = await refusedRefund(7200);
  await refund(site, id, { amount: 1200, once: "second" });
  const [paid] = await site.bank.payments();
  assert(paid);
  await site.bank.takeBack(paid.reference, "refund", 3000);
  await site.advance(day);
  const [sent] = await site.bank.refunds();
  assert(sent);
  const { approvals, confirmed, goingBack, transfers } = await site.staff("money.payment", { id });
  const [first, second] = approvals;
  assert(first && second);
  expect([confirmed, goingBack]).toEqual([money(3000), money(600)]);
  const shares = [
    { approval: first.id, reference: sent.id, amount: money(2400) },
    { approval: second.id, reference: sent.id, amount: money(600) },
  ];
  const successes = site.events.filter(({ name }) => name === "refund.succeeded");
  expect(successes.map(({ event }) => event)).toMatchObject(shares);
  expect(transfers).toMatchObject(shares);
});

it("counts a refund once if staff mark it before the provider lists it", async () => {
  const site = await openSite();
  const guest = browserOf(site, null, "guest-1");
  const id = await guest.buy({ title: "A gift", amount: 10_000, email });
  await site.bank.feel({ refunds: "refused" });
  await refund(site, id, { amount: 2000, keep: true, once: "sorry" });
  const [alert] = await site.staff("money.alerts", {});
  await site.staff("money.refund_is_done", { refund: alert?.refund ?? "" });
  await site.settleDown();
  expect(eventsOf(site)).not.toContain("refund.succeeded");
  await site.bank.feel({ refunds: "done" });
  const [paid] = await site.bank.payments();
  await site.bank.takeBack(paid?.reference ?? "", "refund", 2000);
  await site.advance(day / 12);
  expect(await guest.payment(id)).toMatchObject({ refunded: money(2000) });
  expect(await reported(site)).toEqual({ file: ["20.00"], refunds: [money(2000)] });

  // Weeks later a colleague gives the same amount back once more.
  await site.advance(20 * day);
  await site.bank.takeBack(paid?.reference ?? "", "refund", 2000);
  await site.advance(day / 12);
  expect(await guest.payment(id)).toMatchObject({ refunded: money(4000) });
  const [sent] = await site.bank.refunds();
  assert(sent);
  const { approvals, transfers } = await site.staff("money.payment", { id });
  const linked = { approval: approvals[0]?.id, reference: sent.id, amount: money(2000) };
  expect(transfers).toMatchObject([linked]);
  expect(site.events.filter(({ name }) => name === "refund.succeeded")).toMatchObject([
    { event: linked },
  ]);
  expect(await site.staff("money.alerts", {})).toHaveLength(1);
  await booksAgree(site);
});

async function refusedRefund(amount = 2400) {
  const site = await openSite();
  const buyer = browserOf(site, "asha");
  const id = await buyer.buy({ title: "Pottery lesson", amount });
  await site.bank.feel({ refunds: "refused" });
  await refund(site, id, { amount: 2400, once: "first" });
  const [alert] = await site.staff("money.alerts", {});
  const [paid] = await site.bank.payments();
  assert(alert?.refund && alert.canTryAgain && paid);
  const dashboard = () => site.bank.takeBack(paid.reference, "refund", 2400);
  return { site, buyer, id, request: { refund: alert.refund }, dashboard };
}

it("does not pay another £24 after a restore loses the staff record of a bank transfer", async () => {
  const { site, buyer, id, request } = await refusedRefund();
  const restore = await site.backUp();
  await site.staff("money.refund_is_done", request);
  expect((await site.staff("money.payment", { id })).isBack).toBe(true);

  await restore();
  await site.bank.feel({ refunds: "done" });
  await buyer.refund(id);
  await site.advance(7 * day);
  expect(await wentBack(site)).toEqual([]);
  expect(await buyer.payment(id)).toMatchObject({ status: "refunded", refunded: money(2400) });
  expect(await reported(site)).toEqual({ file: [], refunds: [] });
  expect(await site.staff("money.payment", { id })).toMatchObject({
    isBack: false,
    left: money(0),
    refunds: [{ id: request.refund, amount: money(2400), state: "by_hand" }],
    alerts: [{ ...request, canTryAgain: false }],
  });

  await site.staff("money.refund_is_done", request);
  const restoredCompletion = await site.backUp();
  await restoredCompletion();
  await site.advance(2 * day);
  expect(await site.staff("money.payment", { id })).toMatchObject({
    isBack: true,
    refunds: [{ id: request.refund, amount: money(2400), state: "done" }],
    story: expect.arrayContaining([
      expect.objectContaining({ words: expect.stringContaining("Mira") }),
    ]),
    alerts: [],
  });
  expect(await reported(site)).toEqual({ file: ["24.00"], refunds: [money(2400)] });
  expect(await wentBack(site)).toEqual([]);
});

it("blocks stale staff retries before recovery runs and through a second restore", async () => {
  const { site, id, request } = await refusedRefund();
  const other = await browserOf(site, "ben").buy({ amount: 1200 });
  const restore = await site.backUp();
  await restore();
  await site.bank.feel({ refunds: "done", answers: false });
  const held = async () => {
    const [alert] = await site.staff("money.alerts", {});
    assert(alert);
    expect(alert).toMatchObject({ ...request, payment: id, canTryAgain: false, canSolve: false });
    await expect(site.staff("money.solved", { about: alert.about })).rejects.toMatchObject({
      code: "condition",
    });
    await expect(site.staff("money.refund_again", request)).rejects.toMatchObject({
      code: "condition",
    });
  };
  await held();
  await site.advance(day);
  const resume = await site.backUp();
  await resume();
  await held();

  await site.bank.feel({ answers: true });
  await refund(site, other);
  await site.advance(7 * day);
  await held();
  expect(await wentBack(site)).toEqual([1200]);
  expect((await site.staff("money.payment", { id: other })).isBack).toBe(true);
});

it("recognizes a provider retry completed after the backup without paying it again", async () => {
  const { site, id, request } = await refusedRefund();
  const restore = await site.backUp();
  await site.bank.feel({ refunds: "done" });
  await site.staff("money.refund_again", request);
  await site.settleDown();
  expect(await wentBack(site)).toEqual([2400]);

  await restore();
  await site.advance(2 * day);
  expect(await site.staff("money.payment", { id })).toMatchObject({
    isBack: true,
    refunds: [{ id: request.refund, state: "done" }],
    alerts: [],
  });
  expect(await reported(site)).toEqual({ file: ["24.00"], refunds: [money(2400)] });
  expect(await wentBack(site)).toEqual([2400]);
});

it("counts one dashboard return when staff verify it covers the restored refund", async () => {
  const { site, buyer, id, request, dashboard } = await refusedRefund(4800);
  const restore = await site.backUp();
  await dashboard();
  await restore();
  await site.advance(day);

  const pending = await site.staff("money.payment", { id });
  expect(pending).toMatchObject({
    isBack: false,
    left: money(0),
    alerts: [{ refundMatch: { requested: request.refund }, canTryAgain: false, canSolve: false }],
  });
  expect(await buyer.payment(id)).toMatchObject({ status: "paid", refunded: money(2400) });
  expect(await reported(site)).toEqual({ file: ["24.00"], refunds: [money(2400)] });
  expect(pending.transfers).toEqual([]);
  expect(eventsOf(site)).not.toContain("refund.succeeded");
  const [question] = pending.alerts;
  assert(question?.refundMatch);
  const { about } = question;
  await expect(site.staff("money.solved", { about })).rejects.toMatchObject({ code: "condition" });
  await expect(site.staff("money.refund_is_done", request)).rejects.toMatchObject({
    code: "condition",
  });

  const resume = await site.backUp();
  await resume();
  await site.staff("money.refund_was_marked", { about, match: "same" });
  await expect(
    site.staff("money.refund_was_marked", { about, match: "separate" }),
  ).rejects.toMatchObject({ code: "condition" });
  await site.bank.feel({ refunds: "done" });
  await site.advance(2 * day);
  expect(site.events.filter(({ name }) => name === "refund.succeeded")).toMatchObject([
    {
      event: {
        approval: pending.approvals[0]?.id,
        reference: question.refundMatch.taken,
        amount: money(2400),
      },
    },
  ]);
  expect(await site.staff("money.payment", { id })).toMatchObject({
    left: money(2400),
    isBack: true,
    story: expect.arrayContaining([
      expect.objectContaining({ words: expect.stringContaining(question.refundMatch.taken) }),
    ]),
    alerts: [],
  });
  expect(await reported(site)).toEqual({ file: ["24.00"], refunds: [money(2400)] });
  expect(await wentBack(site)).toEqual([2400]);
});

it("keeps an unverified transfer on hold after staff identify a separate dashboard return", async () => {
  const { site, id, request, dashboard } = await refusedRefund(4800);
  const restore = await site.backUp();
  await restore();
  await site.advance(day);
  await dashboard();
  await site.advance(day);
  const [question] = await site.staff("money.alerts", {});
  assert(question?.refundMatch);
  await site.staff("money.refund_was_marked", { about: question.about, match: "separate" });
  await site.bank.feel({ refunds: "done" });
  await site.advance(2 * day);
  expect(await site.staff("money.payment", { id })).toMatchObject({
    left: money(0),
    isBack: false,
    alerts: expect.arrayContaining([expect.objectContaining({ ...request, canTryAgain: false })]),
  });
  expect((await reported(site)).refunds).toEqual([money(2400)]);
  await site.staff("money.refund_is_done", request);
  expect(await reported(site)).toEqual({
    file: ["24.00", "24.00"],
    refunds: [money(2400), money(2400)],
  });
  expect(await wentBack(site)).toEqual([2400]);
});

it.each(["same", "separate"] as const)(
  "checks a late dashboard return against a confirmed transfer (%s)",
  async (match) => {
    const { site, buyer, id, request, dashboard } = await refusedRefund(4800);
    const restore = await site.backUp();
    await restore();
    await site.staff("money.refund_is_done", request);
    await dashboard();
    await site.advance(day);
    expect(await reported(site)).toEqual({ file: ["24.00"], refunds: [money(2400)] });
    const [question] = await site.staff("money.alerts", {});
    assert(question?.refundMatch);
    await site.staff("money.refund_was_marked", { about: question.about, match });
    expect(await site.staff("money.payment", { id })).toMatchObject({
      left: money(match === "same" ? 2400 : 0),
      isBack: true,
    });
    expect(await buyer.payment(id)).toMatchObject({
      refunded: money(match === "same" ? 2400 : 4800),
    });
    expect((await reported(site)).refunds).toEqual(
      match === "same" ? [money(2400)] : [money(2400), money(2400)],
    );
    expect(await wentBack(site)).toEqual([2400]);
  },
);

async function twoRefunds(amount: number, before: "first" | "both" | "confirmed" = "first") {
  const { site, id, request, dashboard } = await refusedRefund(7200);
  if (before === "confirmed") await site.staff("money.refund_is_done", request);
  const second = () => refund(site, id, { amount, once: "second" });
  await site.advance(day);
  if (before === "both") await second();
  const restore = await site.backUp();
  await restore();
  if (before !== "both") await second();
  const other = (await site.staff("money.alerts", {})).find(
    (one) => one.refund && one.refund !== request.refund,
  );
  assert(other?.refund);
  await dashboard();
  return { site, id, earlier: request.refund, newer: other.refund, dashboard };
}

it.each([1000, 3600])(
  "keeps the full %i pence due when the dashboard return matches a restored £24",
  async (amount) => {
    const { site, id, earlier, newer } = await twoRefunds(amount);
    await site.advance(day);
    const payment = await site.staff("money.payment", { id });
    expect(payment.refunds).toContainEqual(
      expect.objectContaining({ id: newer, amount: money(amount), state: "failed" }),
    );
    const decision = payment.alerts.find(({ refundMatch }) => refundMatch?.requested === earlier);
    assert(decision);
    await site.staff("money.refund_was_marked", { about: decision.about, match: "same" });
    await site.bank.feel({ refunds: "done" });
    await site.advance(2 * day);
    expect(await wentBack(site)).toEqual([2400, amount]);
    expect((await reported(site)).refunds).toEqual([money(amount), money(2400)]);
    await booksAgree(site);
  },
);

it("counts one dashboard return when staff mark the second of two restored requests", async () => {
  const { site, earlier, newer } = await twoRefunds(2400, "both");
  await expect(site.staff("money.refund_is_done", { refund: newer })).rejects.toMatchObject({
    code: "condition",
  });
  const [question] = await site.staff("money.alerts", {});
  assert(question?.heldRefund === earlier);
  await site.staff("money.solved", { about: question.about });
  await site.bank.feel({ refunds: "done" });
  await site.advance(7 * day);
  expect(await site.staff("money.alerts", {})).toMatchObject([
    { refund: earlier, canTryAgain: false },
  ]);
  expect(await reported(site)).toEqual({ file: ["24.00"], refunds: [money(2400)] });
  expect(await wentBack(site)).toEqual([2400]);
});

it("keeps the confirmed transfer separate when the dashboard covers the newer request", async () => {
  const { site } = await twoRefunds(2400, "confirmed");
  await site.bank.feel({ refunds: "done" });
  await site.advance(2 * day);
  const [question] = await site.staff("money.alerts", {});
  assert(question?.asksWhichRefund);
  await site.staff("money.solved", { about: question.about });
  await site.advance(7 * day);
  expect(await site.staff("money.alerts", {})).toEqual([]);
  expect((await reported(site)).refunds).toEqual([money(2400), money(2400)]);
  expect(await wentBack(site)).toEqual([2400]);
});

it.each(["current", "restored"])(
  "leaves a separate retry decision for the %s request after identifying the earlier refund",
  async (newerState) => {
    const { site, earlier, newer } = await twoRefunds(2400);
    await site.bank.feel({ refunds: "done" });
    await site.advance(day);
    if (newerState === "restored") {
      const resume = await site.backUp();
      await resume();
    }
    const [question] = await site.staff("money.alerts", {});
    assert(question?.heldRefund === earlier && !question.canTryAgain);
    await site.staff("money.refund_was_marked", { about: question.about });
    await site.advance(7 * day);
    expect(await wentBack(site)).toEqual([2400]);
    expect(await site.staff("money.alerts", {})).toMatchObject([
      { refund: newer, canTryAgain: newerState === "current" },
    ]);
    if (newerState === "current") {
      await site.staff("money.refund_again", { refund: newer });
      await site.settleDown();
    }
    expect(await wentBack(site)).toEqual(newerState === "current" ? [2400, 2400] : [2400]);
    await booksAgree(site);
  },
);

it("retires a stale choice when the dashboard covers both £24 requests", async () => {
  const { site, id, dashboard, earlier } = await twoRefunds(2400);
  await site.advance(day);
  const [first] = await site.staff("money.alerts", {});
  assert(first?.heldRefund === earlier);
  await dashboard();
  await site.bank.feel({ refunds: "done" });
  await site.advance(day);
  await expect(site.staff("money.refund_was_marked", { about: first.about })).rejects.toMatchObject(
    {
      code: "condition",
    },
  );
  const [second] = await site.staff("money.alerts", {});
  assert(second?.refundMatch?.requested === earlier);
  await site.staff("money.refund_was_marked", { about: second.about, match: "same" });
  await site.advance(7 * day);
  expect(await wentBack(site)).toEqual([2400, 2400]);
  expect(await reported(site)).toEqual({
    file: ["24.00", "24.00"],
    refunds: [money(2400), money(2400)],
  });
  expect(await site.staff("money.payment", { id })).toMatchObject({
    left: money(2400),
    isBack: true,
    alerts: [],
  });
});

it("recovers a later automatic retry by its provider request name", async () => {
  const { site, id, request } = await refusedRefund();
  const { approvals } = await site.staff("money.payment", { id });
  const restore = await site.backUp();
  await site.bank.feel({ refunds: "bounce" });
  await site.advance(day / 12);
  await site.bank.feel({ refunds: "done" });
  await site.advance(2 * day);
  const [, retry] = await site.bank.refunds();
  assert(retry);
  await restore();
  await site.advance(day);
  expect(await site.staff("money.payment", { id })).toMatchObject({
    isBack: true,
    refunds: [{ id: request.refund, state: "done" }],
    transfers: [
      { approval: approvals[0]?.id, refund: request.refund, reference: retry.id, at: retry.at },
    ],
    alerts: [],
  });
  expect(await reported(site)).toEqual({ file: ["24.00"], refunds: [money(2400)] });
  expect(await site.bank.refunds()).toMatchObject([
    { fails: true },
    { fails: false, minorUnits: 2400 },
  ]);
});

it("settles a held refund when the bank later confirms the exact transfer", async () => {
  let visible = false;
  const site = await openSite({
    bankIs: (provider) => ({
      history: null,
      lookRefund: (asked) => (visible ? provider.lookRefund(asked) : Effect.succeed(null)),
    }),
  });
  const buyer = browserOf(site, "asha");
  const id = await buyer.buy({ amount: 2400 });
  await site.bank.feel({ refunds: "refused" });
  await refund(site, id);
  const restore = await site.backUp();
  await site.bank.feel({ refunds: "done" });
  await site.advance(day);
  const [transfer] = await site.bank.refunds();
  assert(transfer);
  await restore();
  await site.advance(day);
  expect((await site.staff("money.payment", { id })).isBack).toBe(false);

  visible = true;
  await notify(site, { id: transfer.id });
  await site.settleDown();
  expect(await site.staff("money.payment", { id })).toMatchObject({ isBack: true, alerts: [] });
  expect(await wentBack(site)).toEqual([2400]);
});

it("sends nothing after staff gave it back, whatever a try from before a restore came to", async () => {
  const site = await openSite();
  const guest = browserOf(site, null, "guest-1");
  const id = await guest.buy({ title: "A gift", amount: 10_000, email });
  await site.bank.feel({ refunds: "refused" });
  await refund(site, id, { amount: 2000, keep: true, once: "sorry" });
  const [alert] = await site.staff("money.alerts", {});
  const given = { refund: alert?.refund ?? "" };
  const restore = await site.backUp();
  await site.bank.feel({ refunds: "bounce" });
  await site.staff("money.refund_again", given);
  await site.settleDown();
  await restore();
  await site.staff("money.refund_is_done", given);
  await site.bank.feel({ refunds: "done" });
  const [paid] = await site.bank.payments();
  await site.bank.takeBack(paid?.reference ?? "", "dispute", 500);
  await site.advance(20 * day);
  const arrived = (await site.bank.refunds()).filter(({ fails }) => !fails);
  expect(arrived.map(({ minorUnits }) => minorUnits)).toEqual([500]);
  expect(await guest.payment(id)).toMatchObject({ refunded: money(2500) });
});

it("tells staff what is left to give back after they gave a part of it at the provider", async () => {
  const site = await openSite();
  const id = await browserOf(site, null, "guest-1").buy({ title: "A trip", amount: 30_000, email });
  const [paid] = await site.bank.payments();
  await site.bank.feel({ refunds: "refused" });
  await refund(site, id, { amount: 12_000, keep: true, once: "a" });
  await site.advance(8 * day);
  await site.bank.takeBack(paid?.reference ?? "", "refund", 2000);
  await site.advance(day);
  expect(await site.staff("money.alerts", {})).toMatchObject([
    { payment: id, words: expect.stringMatching(/^£100\.00 couldn't go back/u) },
  ]);
});

it("counts what staff gave back at the provider for the refund of that amount", async () => {
  const site = await openSite();
  const guest = browserOf(site, null, "guest-1");
  const id = await guest.buy({ title: "A trip", amount: 30_000, email });
  const [paid] = await site.bank.payments();
  await site.bank.feel({ refunds: "refused" });
  await refund(site, id, { amount: 12_000, keep: true, once: "a" });
  await refund(site, id, { amount: 4000, keep: true, once: "b" });
  await site.advance(8 * day);
  for (const [minorUnits, words] of [
    [4000, "£40.00"],
    [12_000, "£120.00"],
  ] as const) {
    const alerts = await site.staff("money.alerts", {});
    const alert = alerts.find((one) => one.words.startsWith(words));
    await site.bank.takeBack(paid?.reference ?? "", "refund", minorUnits);
    await site.staff("money.refund_is_done", { refund: alert?.refund ?? "" });
    await site.advance(day);
    await booksAgree(site);
  }
  expect((await reported(site)).file).toEqual(["40.00", "120.00"]);
  expect(await site.staff("money.alerts", {})).toEqual([]);
});

it.each([
  { answer: "it was the marked one", days: 0, wasMarked: true },
  { answer: "it was the marked one", days: 8, wasMarked: true },
  { answer: "it was the other one", days: 0, wasMarked: false },
])("asks which refund staff made at the provider: $answer, owed for $days days", async (one) => {
  const site = await openSite();
  const guest = browserOf(site, null, "guest-1");
  const id = await guest.buy({ title: "A trip", amount: 30_000, email });
  const [paid] = await site.bank.payments();
  await site.bank.feel({ refunds: "refused" });
  await refund(site, id, { amount: 4000, keep: true, once: "a" });
  await site.advance(8 * day);
  const [first] = await site.staff("money.alerts", {});
  await refund(site, id, { amount: 4000, keep: true, once: "b" });
  await site.advance(one.days * day);
  await site.staff("money.refund_is_done", { refund: first?.refund ?? "" });
  await site.advance(60_000);
  await site.bank.takeBack(paid?.reference ?? "", "refund", 4000);
  await site.advance(day);

  const [question, ...others] = await site.staff("money.alerts", {});
  expect(others).toEqual([]);
  expect(question).toMatchObject({ payment: id, refund: null, asksWhichRefund: true });
  const pending = await site.staff("money.payment", { id });
  expect(pending.transfers).toEqual([]);
  expect(eventsOf(site)).not.toContain("refund.succeeded");
  expect(question?.words).toContain("£40.00");
  expect(question?.words.split("marked as given back")).toEqual([
    expect.stringContaining("March 10, 2027 at 9:00 AM"),
    expect.stringMatching(/website.*March 18, 2027 at 9:00 AM.*website/u),
  ]);
  await site.bank.feel({ refunds: "done" });
  const about = question?.about ?? "";
  await (one.wasMarked
    ? site.staff("money.refund_was_marked", { about })
    : site.staff("money.solved", { about }));
  await site.advance(10 * day);

  const [dashboard] = await site.bank.refunds();
  assert(dashboard);
  const chosen = pending.approvals[one.wasMarked ? 0 : 1];
  assert(chosen);
  const confirmations = site.events.filter(
    ({ name, event }) => name === "refund.succeeded" && event["reference"] === dashboard.id,
  );
  expect(confirmations).toMatchObject([{ event: { approval: chosen.id, amount: money(4000) } }]);
  // If it was the other one, the marked one went back by bank transfer.
  expect(await wentBack(site)).toEqual(one.wasMarked ? [4000, 4000] : [4000]);
  expect(await guest.payment(id)).toMatchObject({ refunded: money(8000) });
  expect((await reported(site)).file).toEqual(["40.00", "40.00"]);
  expect(await site.staff("money.alerts", {})).toEqual([]);
  await expect(site.staff("money.refund_was_marked", { about })).rejects.toMatchObject({
    code: "condition",
  });
});

it("matches two marked refunds after one answer and sends only the remaining refund", async () => {
  const site = await openSite();
  const guest = browserOf(site, null, "guest-1");
  const id = await guest.buy({ title: "A trip", amount: 30_000, email });
  const [paid] = await site.bank.payments();
  await site.bank.feel({ refunds: "refused" });
  for (const once of ["a", "b", "c"]) await refund(site, id, { amount: 4000, keep: true, once });
  const [, ...marked] = await site.staff("money.alerts", {});
  for (const alert of marked)
    await site.staff("money.refund_is_done", { refund: alert.refund ?? "" });
  for (const _ of marked) await site.bank.takeBack(paid?.reference ?? "", "refund", 4000);
  await site.advance(day);
  await site.bank.feel({ refunds: "done" });
  const questions = await site.staff("money.alerts", {});
  expect(questions).toMatchObject([{ payment: id, asksWhichRefund: true }]);
  await site.staff("money.refund_was_marked", { about: questions[0]?.about ?? "" });
  await site.advance(day);
  expect(await site.bank.refunds()).toMatchObject([
    { ours: false, minorUnits: 4000 },
    { ours: false, minorUnits: 4000 },
    { ours: true, minorUnits: 4000 },
  ]);
  expect(await guest.payment(id)).toMatchObject({ refunded: money(12000) });
  expect(await site.staff("money.alerts", {})).toEqual([]);
  await booksAgree(site);
});

it("tells staff if a refund went out while somebody gave a part of it back", async () => {
  let atThatMoment = async () => {};
  const site = await openSite({
    bankIs: (real) => ({
      refund: (asked) =>
        Effect.andThen(
          Effect.promise(async () => atThatMoment()),
          real.refund(asked),
        ),
    }),
  });
  const id = await browserOf(site, null, "guest-1").buy({ title: "A gift", amount: 10_000, email });
  await site.bank.feel({ refunds: "refused" });
  await refund(site, id, { amount: 3000, keep: true, once: "sorry" });
  await site.bank.feel({ refunds: "done" });
  const [paid] = await site.bank.payments();
  const [attempt] = await site.bank.checkouts();
  assert.isDefined(attempt);
  atThatMoment = async () => {
    atThatMoment = async () => {};
    await site.bank.takeBack(paid?.reference ?? "", "refund", 2000);
    await site.job("payments.compare_taken_back", { id: attempt.id });
  };
  await site.advance(day / 12);
  const sent = await site.bank.refunds();
  expect(sent).toMatchObject([{ minorUnits: 2000 }, { minorUnits: 3000 }]);
  const [dashboard, retry] = sent;
  assert(dashboard && retry);
  const { approvals, transfers, confirmed } = await site.staff("money.payment", { id });
  expect(approvals).toMatchObject([{ amount: money(3000) }]);
  const [decision] = approvals;
  assert(decision);
  const movements = [
    { approval: decision.id, reference: dashboard.id, amount: money(2000) },
    { approval: decision.id, reference: retry.id, amount: money(3000) },
  ];
  expect(confirmed).toEqual(money(5000));
  expect(transfers).toHaveLength(2);
  const successes = site.events
    .filter(({ name }) => name === "refund.succeeded")
    .map(({ event }) => event);
  expect(successes).toHaveLength(2);
  for (const part of movements) {
    expect(transfers).toContainEqual(expect.objectContaining(part));
    expect(successes).toContainEqual(expect.objectContaining(part));
  }
  expect(await site.staff("money.alerts", {})).toMatchObject([
    { words: expect.stringContaining("gave £30.00 back, and only £10.00 was still due") },
  ]);
  await booksAgree(site);
});

it("counts a dispute for a refund that the buyer's bank had sent back unnoticed", async () => {
  const site = await openSite();
  const guest = browserOf(site, null, "guest-1");
  const id = await guest.buy({ title: "A course", amount: 5000, email });
  await refund(site, id);
  const [sent] = await site.bank.refunds();
  await site.bank.returnRefund(sent?.id ?? "");
  const [paid] = await site.bank.payments();
  await site.bank.takeBack(paid?.reference ?? "", "dispute", 2763);
  await site.advance(day / 12);
  await site.advance(day / 12);
  expect((await site.bank.refunds()).filter(({ fails }) => !fails)).toMatchObject([
    { minorUnits: 2763 },
    { minorUnits: 2237 },
  ]);
  expect(await guest.payment(id)).toMatchObject({ status: "refunded" });
  await booksAgree(site);
});

it("sends only what the provider hasn't given back already", async () => {
  const site = await openSite();
  const guest = browserOf(site, null, "guest-1");
  const id = await guest.buy({ title: "A trip", amount: 30_000, email });
  await site.bank.feel({ refunds: "refused" });
  await refund(site, id);
  await site.bank.feel({ refunds: "done" });
  const [paid] = await site.bank.payments();
  // Nobody tells Pakshi of this one before it tries again.
  await site.bank.takeBack(paid?.reference ?? "", "refund", 17_857);
  await site.advance(day / 12);
  expect(await wentBack(site)).toEqual([17_857, 12_143]);
  expect(await guest.payment(id)).toMatchObject({ status: "refunded" });
  expect(await site.staff("money.alerts", {})).toEqual([]);
  await booksAgree(site);
});

it("finds what went back while the provider didn't answer, also before the first comparison", async () => {
  const site = await openSite();
  const guest = browserOf(site, null, "guest-1");
  const id = await guest.buy({ title: "A gift", email });
  const [paid] = await site.bank.payments();
  await site.bank.feel({ answers: false });
  await site.bank.takeBack(paid?.reference ?? "", "refund", 1000);
  await site.advance(3 * day);
  await site.bank.feel({ answers: true });
  await site.advance(day / 12);
  expect(await guest.payment(id)).toMatchObject({ status: "refunded" });
});

it("works a refund out from what the provider still has, before any notice of that", async () => {
  const site = await openSite();
  const guest = browserOf(site, null, "guest-1");
  const id = await guest.buy({ title: "A trip", amount: 30_000, email });
  const [paid] = await site.bank.payments();
  const reference = paid?.reference ?? "";
  await site.bank.takeBack(reference, "refund", 7857);
  // Staff see it as soon as they want to refund.
  expect(await site.staff("money.prepare_refund", { payment: id, left: null })).toMatchObject({
    left: money(22_143),
  });
  await site.bank.takeBack(reference, "refund", 10_000);
  await refund(site, id);
  expect(await wentBack(site)).toEqual([7857, 10_000, 12_143]);
  expect(await guest.payment(id)).toMatchObject({ status: "refunded" });
  await booksAgree(site);
});

it("doesn't believe that a refund is done if the provider gave back another amount", async () => {
  const site = await openSite({
    bankIs: {
      refund: () =>
        Effect.succeed({
          state: "done",
          amount: { minorUnits: 300, currency: "GBP" },
          at: new Date(0),
        }),
    },
  });
  const id = await browserOf(site, null, "guest-1").buy({ title: "A gift", email });
  await refund(site, id);
  expect(await site.staff("money.alerts", {})).toMatchObject([
    { payment: id, words: expect.stringContaining("gave £3.00 back, and Pakshi asked for £10.00") },
  ]);
  const payment = await site.staff("money.payment", { id });
  expect(payment).toMatchObject({
    isBack: false,
    approvals: [{ amount: money(1000), parts: [{ source: id, amount: money(1000) }] }],
  });
  const [approval] = payment.approvals;
  assert(approval);
  expect(payment.refunds).toHaveLength(2);
  const sent = payment.refunds.find((row) => row.state === "done");
  const rest = payment.refunds.find((row) => row.state === "by_hand");
  assert(sent && rest);
  expect(sent).toMatchObject({ approval: approval.id, amount: money(300) });
  expect(rest).toMatchObject({ approval: approval.id, amount: money(700) });
  expect(payment.transfers).toMatchObject([
    {
      approval: approval.id,
      refund: sent.id,
      reference: sent.reference,
      amount: money(300),
      at: 0,
    },
  ]);
  await site.staff("money.refund_is_done", { refund: rest.id });
  const settled = await site.staff("money.payment", { id });
  expect(settled).toMatchObject({
    isBack: true,
    approvals: [approval],
    transfers: payment.transfers,
  });
  expect(site.events.filter(({ name }) => name.startsWith("refund."))).toMatchObject([
    { name: "refund.approved", event: { approval: approval.id, amount: money(1000) } },
    {
      name: "refund.succeeded",
      event: {
        approval: approval.id,
        amount: money(300),
        payment: { confirmed: money(300), goingBack: money(700) },
      },
    },
  ]);
  expect(settled.refunds.find((row) => row.id === rest.id)).toMatchObject({
    state: "done",
    provider: null,
    reference: null,
  });
});

it("keeps its tries for a bank that refuses, however often the provider doesn't answer", async () => {
  const site = await openSite();
  const id = await browserOf(site, null, "guest-1").buy({ title: "A gift", email });
  await site.bank.feel({ refunds: "refused" });
  await refund(site, id);
  await site.bank.feel({ answers: false });
  await site.advance(day);
  await site.bank.feel({ answers: true });
  await site.advance(day);
  expect(await site.staff("money.alerts", {})).toMatchObject([
    { words: expect.stringContaining("Pakshi tries again") },
  ]);
  await site.bank.feel({ refunds: "done" });
  await site.advance(3 * day);
  expect(await wentBack(site)).toEqual([1000]);
  expect(await site.staff("money.alerts", {})).toEqual([]);
});

it.each(["interrupted", "lost"] as const)(
  "recovers one £12 bank transfer when the refund response is %s",
  async (response) => {
    const site = await openSite({
      bankIs: (bank) => ({
        refund: (asked) =>
          bank
            .refund(asked)
            .pipe(
              Effect.andThen(
                response === "interrupted"
                  ? Effect.interrupt
                  : new ProviderUnclear({ message: "Connection closed", keyRefused: false }),
              ),
            ),
      }),
    });
    const buyer = browserOf(site, "asha");
    const id = await buyer.buy({ title: "Pottery course", amount: 3600 });
    await refund(site, id, { amount: 1200, once: "late" });
    expect(await buyer.payment(id)).toMatchObject({ confirmed: money(0), goingBack: money(1200) });
    expect(await wentBack(site)).toEqual([1200]);
    expect(await site.staff("money.payment", { id })).toMatchObject({
      transfers: [],
      refunds: [{ state: response === "lost" ? "processing" : "asked" }],
      alerts: [],
    });
    expect(eventsOf(site)).not.toContain("refund.succeeded");
    await site.advance(day);
    const detail = await site.staff("money.payment", { id });
    expect(await buyer.payment(id)).toMatchObject({ confirmed: money(1200), goingBack: money(0) });
    const [transfer] = detail.transfers;
    assert(transfer);
    expect(site.events.filter(({ name }) => name === "refund.succeeded")).toMatchObject([
      {
        event: { approval: transfer.approval, reference: transfer.reference, amount: money(1200) },
      },
    ]);
    expect(detail).toMatchObject({
      refunds: [{ state: "done" }],
      alerts: [],
    });
    expect(await wentBack(site)).toEqual([1200]);
    expect(await reported(site)).toEqual({ file: ["12.00"], refunds: [money(1200)] });
  },
);

it("tells staff immediately when a missing provider key blocks a refund", async () => {
  const site = await openSite();
  const id = await browserOf(site, "asha").buy({ title: "Pottery course", amount: 1200 });
  site.retireProvider("pretend");
  await refund(site, id);
  expect(await site.staff("money.payment", { id })).toMatchObject({
    refunds: [{ state: "asked" }],
    alerts: [{ words: expect.stringContaining("Keys removed") }],
  });
  expect(await wentBack(site)).toEqual([]);
});

it("keeps an accepted refund pending while the bank cannot find it", async () => {
  let visible = false;
  const site = await openSite({
    bankIs: (bank) => ({
      refund: (asked) => Effect.as(bank.refund(asked), { state: "processing" } as const),
      lookRefund: (asked) => (visible ? bank.lookRefund(asked) : Effect.succeed(null)),
      takenBack: (payment) => (visible ? bank.takenBack(payment) : Effect.succeed([])),
      history: null,
    }),
  });
  const id = await browserOf(site, "asha").buy({ title: "Pottery course", amount: 3600 });
  await refund(site, id, { amount: 1200, once: "late" });
  await site.bank.feel({ refunds: "refused" });
  await site.advance(day / 24);
  const payment = await site.staff("money.payment", { id });
  expect(payment).toMatchObject({ refunds: [{ state: "processing" }], transfers: [], alerts: [] });
  const [pending] = payment.refunds;
  assert(pending);
  await site.staff("money.refund_again", { refund: pending.id });
  await site.settleDown();
  expect(await site.staff("money.payment", { id })).toMatchObject({
    refunds: [{ state: "processing" }],
    alerts: [],
  });
  visible = true;
  await site.advance(day);
  const [sent] = await site.bank.refunds();
  assert(sent);
  expect(await site.staff("money.payment", { id })).toMatchObject({
    refunds: [{ state: "done" }],
    transfers: [{ refund: pending.id, reference: sent.id, at: sent.at, amount: money(1200) }],
    alerts: [],
  });
  expect(await wentBack(site)).toEqual([1200]);
});

it("tells staff once about a refund that the provider holds for a week", async () => {
  const site = await openSite({
    bankIs: {
      refund: () => Effect.succeed({ state: "processing" }),
      lookRefund: () => Effect.succeed({ state: "processing" }),
    },
  });
  const id = await browserOf(site, null, "guest-1").buy({ title: "A gift", email });
  await refund(site, id);
  await site.advance(6 * day);
  expect(await site.staff("money.alerts", {})).toEqual([]);
  await site.advance(2 * day);
  const [alert, ...others] = await site.staff("money.alerts", {});
  expect(others).toEqual([]);
  expect(alert).toMatchObject({ payment: id, words: expect.stringContaining("your balance") });
  await site.staff("money.solved", { about: alert?.about ?? "" });
  await site.advance(5 * day);
  expect(await site.staff("money.alerts", {})).toEqual([]);
});

it("replaces a returned course refund once when the bank sends no notice", async () => {
  const site = await openSite();
  const buyer = browserOf(site, "asha");
  const id = await buyer.buy({ title: "Pottery course", amount: 1500 });
  await refund(site, id);
  const [sent] = await site.bank.refunds();
  assert(sent && !sent.fails);
  const original = await site.staff("money.payment", { id });
  expect(original.isBack).toBe(true);
  const [requested] = original.refunds;
  assert(requested);

  await site.bank.returnRefund(sent.id);
  await site.advance(4 * day);
  expect(await site.bank.refunds()).toMatchObject([
    { id: sent.id, minorUnits: 1500, fails: true },
    { minorUnits: 1500, fails: false },
  ]);
  await buyer.refund(id);
  await site.advance(60 * day);
  expect(await wentBack(site)).toEqual([1500, 1500]);
  const [, replacement] = await site.bank.refunds();
  assert(replacement);
  const link = { approval: requested.approval, refund: requested.id, amount: money(1500) };
  expect(await site.staff("money.payment", { id })).toMatchObject({
    isBack: true,
    left: money(0),
    refunds: [{ amount: money(1500), state: "done" }],
    transfers: [
      { ...link, reference: sent.id, at: sent.at },
      { ...link, reference: replacement.id, at: replacement.at },
    ],
    alerts: [],
  });
  expect(site.events.filter(({ name }) => name === "refund.succeeded")).toMatchObject([
    { event: { approval: requested.approval, reference: sent.id } },
    { event: { approval: requested.approval, reference: replacement.id } },
  ]);
  expect(await buyer.payment(id)).toMatchObject({ status: "refunded", refunded: money(1500) });
  expect(await reported(site)).toEqual({ file: ["15.00"], refunds: [money(1500)] });
});

it("still detects a bank return after the first check missed the original merchant", async () => {
  const site = await openSite();
  const buyer = browserOf(site, "asha");
  const id = await buyer.buy({ amount: 1500 });
  const restore = await site.backUp();
  await restore();
  await refund(site, id);
  const [sent] = await site.bank.refunds();
  assert(sent && !sent.fails);
  site.retireProvider("pretend");
  await site.advance(day);
  site.reconnectProvider("pretend");
  await site.bank.returnRefund(sent.id);
  await site.advance(3 * day);
  expect(await site.bank.refunds()).toMatchObject([
    { id: sent.id, minorUnits: 1500, fails: true },
    { minorUnits: 1500, fails: false },
  ]);
  expect(await site.staff("money.payment", { id })).toMatchObject({
    confirmed: money(1500),
    alerts: [],
  });
});

it("leaves a late bank return for staff if the provider refuses the replacement", async () => {
  let visible = false;
  const site = await openSite({
    bankIs: (bank) => ({
      history: null,
      lookRefund: (asked) => (visible ? bank.lookRefund(asked) : Effect.succeed(null)),
    }),
  });
  const buyer = browserOf(site, "asha");
  const id = await buyer.buy({ title: "Pottery course", amount: 1500 });
  await refund(site, id);
  await site.advance(20 * day);
  expect(await reported(site)).toEqual({ file: ["15.00"], refunds: [money(1500)] });
  const [sent] = await site.bank.refunds();
  assert(sent && !sent.fails);
  visible = true;
  await site.bank.returnRefund(sent.id);
  await site.bank.feel({ refunds: "refused" });
  await site.advance(40 * day);
  expect(await site.staff("money.payment", { id })).toMatchObject({
    isBack: false,
    left: money(0),
    refunds: [{ amount: money(1500), state: "failed", doneAt: null }],
    transfers: [{ reference: sent.id, amount: money(1500), at: sent.at }],
    alerts: [{ payment: id, canTryAgain: true }],
  });
  expect(await site.bank.refunds()).toMatchObject([{ id: sent.id, fails: true }]);
  const all = { from: null, until: null, accountId: null, cursor: null };
  const history = await site.call("payments.all", all, { visitor: buyer.visitor });
  expect(history.items).toMatchObject([{ id, refunded: money(1500), refunds: [] }]);
  expect(await reported(site)).toEqual({ file: [], refunds: [] });
});

it("recovers a late refund notice when the bank is temporarily unavailable", async () => {
  const site = await openSite();
  const buyer = browserOf(site, "asha");
  const id = await buyer.buy({ title: "Pottery course", amount: 1500 });
  await refund(site, id);
  await site.advance(46 * day);
  const [sent] = await site.bank.refunds();
  assert(sent && !sent.fails);

  await site.bank.returnRefund(sent.id);
  await site.bank.feel({ answers: false });
  expect(await notify(site, { id: sent.id })).toBe(200);
  await site.advance(day / 12);
  await site.bank.feel({ answers: true });
  await site.advance(day);
  expect(await site.bank.refunds()).toMatchObject([
    { id: sent.id, fails: true },
    { minorUnits: 1500, fails: false },
  ]);
  expect(await reported(site)).toEqual({ file: ["15.00"], refunds: [money(1500)] });
  expect(await site.staff("money.payment", { id })).toMatchObject({ isBack: true, alerts: [] });
});

it("gives money back again after the buyer's bank returned it", async () => {
  const site = await openSite();
  const id = await browserOf(site, null, "guest-1").buy({ title: "A gift", email });
  await refund(site, id);
  const [first] = await site.bank.refunds();
  await site.bank.returnRefund(first?.id ?? "");
  expect(await notify(site, { id: first?.id ?? "" })).toBe(200);
  await site.settleDown();
  expect(await site.staff("money.alerts", {})).toMatchObject([
    { payment: id, words: expect.stringContaining("Pakshi tries again") },
  ]);
  await site.advance(day / 12);
  expect((await site.bank.refunds()).map(({ fails }) => fails)).toEqual([true, false]);
  expect(await site.staff("money.alerts", {})).toEqual([]);
  await booksAgree(site);
});

it("leaves a refused refund for its next try, however often the provider sends a notice", async () => {
  const site = await openSite();
  const id = await browserOf(site, null, "guest-1").buy({ title: "A gift", email });
  await site.bank.feel({ refunds: "bounce" });
  await refund(site, id);
  const [checkout] = await site.bank.checkouts();
  assert.isDefined(checkout);
  for (let sent = 0; sent < 3; sent += 1) await notify(site, { id: checkout.id });
  await site.settleDown();
  expect(await site.bank.refunds()).toHaveLength(1);
  await site.advance(day / 12);
  expect(await site.bank.refunds()).toHaveLength(2);
});

it("asks staff for nothing when the owner's account changes after a refund", async () => {
  const site = await openSite();
  const guest = browserOf(site, null, "guest-1");
  const id = await guest.buy({ title: "A gift", email });
  await refund(site, id);
  const [done] = await site.bank.refunds();
  site.useAccount("second");
  await notify(site, { id: done?.id ?? "" });
  await site.settleDown();
  expect(await guest.payment(id)).toMatchObject({ status: "refunded" });
  expect(await site.staff("money.alerts", {})).toEqual([]);
});

it.each(["other account", "missing keys", "manual provider"] as const)(
  "lets staff cancel and verify a restored sale by hand with %s",
  async (reason) => {
    const site = await openSite({
      bankIs: {
        refunds: reason !== "manual provider",
        ...(reason === "other account" && {
          history: () =>
            Effect.fail(
              new ProviderUnclear({ message: "Other merchant unavailable", keyRefused: false }),
            ),
        }),
      },
    });
    const buyer = browserOf(site, "asha");
    const id = await buyer.buy({ amount: 1200, opens: { courses: "ragas" } });
    const restore = await site.backUp();
    await restore();
    if (reason === "missing keys") site.retireProvider("pretend");
    else site.useAccount("second");
    const { seen, left, byHandAt } = await site.staff("money.prepare_refund", {
      payment: id,
      left: null,
    });
    const request = { payment: id, amount: money(300), keep: false, once: "cancel", seen, left };
    await site.staff("money.refund", request);
    // Reconnecting the original merchant cannot turn a manual decision into a queued payment.
    site.reconnectProvider("pretend");
    site.useAccount("first");
    await site.settleDown();
    expect(await site.bank.refunds()).toEqual([]);
    expect(byHandAt).not.toBeNull();
    expect(await site.has("asha", "courses", "ragas")).toBe(false);
    const detail = await site.staff("money.payment", { id });
    expect(detail.refunds).toMatchObject([{ state: "by_hand", amount: money(300) }]);
    const [held] = detail.alerts;
    assert(held?.refund);
    expect(held.canTryAgain).toBe(false);
    await site.advance(day);
    expect(await site.bank.refunds()).toEqual([]);
    await site.staff("money.refund_is_done", { refund: held.refund });
    await site.staff("money.refund", request);
    await site.advance(day);
    expect(await site.staff("money.payment", { id })).toMatchObject({
      confirmed: money(300),
      left: money(900),
      alerts: [],
    });
    expect(await site.bank.refunds()).toEqual([]);
  },
);

it("keeps a restored purchase active while its refund status is unavailable", async () => {
  const site = await openSite({
    bankIs: {
      lookRefund: () => Effect.fail(new ProviderUnclear({ message: "Timeout", keyRefused: false })),
    },
  });
  const id = await browserOf(site, "asha").buy({ amount: 1200, opens: { courses: "ragas" } });
  const restore = await site.backUp();
  await restore();
  await expect(decide(site, id, 300, false)).rejects.toMatchObject({ code: "condition" });
  expect(await site.has("asha", "courses", "ragas")).toBe(true);
  expect(await site.bank.refunds()).toEqual([]);
});

it("lets staff cancel a restored purchase without a transfer after switching accounts", async () => {
  const site = await openSite();
  const id = await browserOf(site, "asha").buy({ amount: 1200, opens: { courses: "ragas" } });
  const restore = await site.backUp();
  await restore();
  site.useAccount("second");
  await decide(site, id, 0, false);
  expect(await site.has("asha", "courses", "ragas")).toBe(false);
  expect(await site.staff("money.payment", { id })).toMatchObject({ refunds: [], alerts: [] });
  expect(await site.bank.refunds()).toEqual([]);
});

it("leaves a refund on another merchant account to staff", async () => {
  const site = await openSite();
  const guest = browserOf(site, null, "guest-1");
  const id = await guest.buy({ title: "A gift", email });
  site.useAccount("second");
  await refund(site, id);
  expect(await site.bank.refunds()).toEqual([]);
  expect(await site.staff("money.alerts", {})).toMatchObject([
    { payment: id, words: expect.stringContaining("give £10.00 back") },
  ]);
  const [asked] = await site.staff("money.alerts", {});
  assert(asked?.refund);
  await site.staff("money.refund_is_done", { refund: asked.refund });
  expect(await site.staff("money.alerts", {})).toEqual([]);
});

it("keeps the books right when a bank takes back money that became credit", async () => {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  const silver = {
    title: "Silver",
    every: "month",
    opens: { videos: "all" },
    amount: 1200,
  } as const;
  const first = await asha.buy(silver);
  await site.advance(day);
  const gold = {
    ...silver,
    title: "Gold",
    opens: { videos: "all", workshops: "all" },
    amount: 3000,
  };
  const second = await asha.buy(gold);
  const [paid] = await site.bank.payments();
  await site.bank.takeBack(paid?.reference ?? "", "dispute", 1200);
  await site.advance(day / 12);
  // It was for Silver, so Gold goes on. Staff see that a part of it isn't paid any more.
  expect(await asha.plans()).toMatchObject([{ title: "Gold" }]);
  expect(await asha.payment(first)).toMatchObject({ status: "refunded" });
  expect(await site.staff("money.alerts", {})).toHaveLength(1);
  await booksAgree(site);
  await refund(site, second);
  // 719 of 743 hours remained at the upgrade. Gold cost 2903p less 1161p of Silver.
  expect(await asha.payment(second)).toMatchObject({ amount: money(1742) });
  expect(await wentBack(site)).toEqual([1200, 1742]);
  await booksAgree(site);
});

it("gives nothing more back when a bank takes a part of a payment", async () => {
  const site = await openSite();
  const guest = browserOf(site, null, "guest-1");
  const id = await guest.buy({
    creates: { bookings: [{ day: "2027-04-01" }] },
    amount: 10_000,
    email,
  });
  const [paid] = await site.bank.payments();
  await site.bank.takeBack(paid?.reference ?? "", "dispute", 2000);
  await site.advance(day / 12);
  expect(await wentBack(site)).toEqual([2000]);
  expect(await guest.payment(id)).toMatchObject({ status: "paid", refunded: money(2000) });
  expect(await listOf(site, "bookings")).toHaveLength(1);
  expect(eventsOf(site)).not.toContain("refund.approved");
  expect(await site.staff("money.alerts", {})).toMatchObject([
    { payment: id, words: expect.stringContaining("£20.00") },
  ]);
  await booksAgree(site);
});

it("leaves disputed money out of the total when a buyer gets a refund too", async () => {
  const site = await openSite();
  const id = await browserOf(site, "asha").buy({ amount: 5000 });
  const [paid] = await site.bank.payments();
  await site.bank.takeBack(paid?.reference ?? "", "dispute", 2000);
  await site.advance(day / 12);
  await refund(site, id, { amount: 1000, keep: true, once: "late" });
  expect(site.events.filter(({ name }) => name === "refund.approved")).toMatchObject([
    { event: { payment: { id, refunded: money(1000) }, amount: money(1000) } },
  ]);
});

it("lists what arrived in a time with what went back since, and to a visitor only their own", async () => {
  const site = await openSite();
  const { guest, deposit, rest, stay } = await bookStay(site);
  await site.advance(60_000);
  await browserOf(site, null, "guest-2").buy({
    title: "A gift",
    amount: 700,
    email: "b@x.example",
  });
  await site.advance(40 * day);
  await refund(site, { stays: stay }, { amount: 2000, keep: true, once: "shower" });
  const start = Date.parse("2027-03-10T08:00:00Z");
  const date = (time: number) => ({ $date: new Date(time).toISOString() });
  const time = { from: null, until: null, accountId: null, cursor: null };

  const { items } = await site.call("payments.all", time);
  expect(items.map(({ title }) => title)).toEqual(["Deposit", "The rest", "A gift"]);
  expect(items[1]).toMatchObject({
    id: rest,
    amount: money(15_000),
    refunded: money(2000),
    refunds: [{ amount: money(2000), at: date(site.now()) }],
  });
  expect(items[0]?.refunds).toEqual([]);
  const firstDay = { ...time, from: date(start), until: date(start + day) };
  expect((await site.call("payments.all", firstDay)).items).toMatchObject([{ id: deposit }]);
  const theirs = await site.call("payments.all", time, { visitor: guest.visitor });
  // The rest is a bill that the business wrote to an address, whoever pays it.
  expect(theirs.items.map(({ id }) => id)).toEqual([deposit]);
});

it("turns the pages of payments that arrived at the same moment", async () => {
  const site = await openSite();
  const guest = browserOf(site, null, "guest-1");
  for (let number = 0; number < 103; number++)
    await guest.start({ creates: { stays: [{ name: `${number}` }] }, amount: 0, email });
  const time = { from: null, until: null, accountId: null };
  const first = await site.call("payments.all", { ...time, cursor: null });
  const rest = await site.call("payments.all", { ...time, cursor: first.nextCursor });
  const ids = [...first.items, ...rest.items].map(({ id }) => id);
  expect(ids).toHaveLength(103);
  expect(new Set(ids).size).toBe(103);
  expect(rest.nextCursor).toBeNull();
});
