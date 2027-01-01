import { accounts } from "@repo/accounts/contract";
import type { ImportCall } from "@repo/data/contract/importing";
import type { Json } from "@repo/definition/wire";
import { Database, tell } from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import { assert, expect, it } from "vitest";

import { browserOf, business, createRecord, listOf, startAs } from "../people.ts";
import { day, money, openSite } from "../site.ts";

const move = (guest: string, account: string) =>
  tell(accounts, "moved", { guest, account, email: `${account}@home.example` });

it("gives to an account what the same browser bought before", async () => {
  const site = await openSite();
  const guest = browserOf(site, null, "guest-1");
  const { id, url } = await guest.start({ title: "A gift", email: "asha@home.example" });
  await site.during(move("guest-1", "asha"));
  const asha = browserOf(site, "asha", "guest-1");
  expect(await asha.start({ title: "A gift", email: "asha@home.example" })).toEqual({ id, url });
  await asha.payAt(url);
  expect(await browserOf(site, "asha").payment(id)).toMatchObject({ status: "paid" });
  // Whoever uses the browser after she signed out sees nothing of hers.
  expect(await guest.payment(id)).toBeNull();
});

it("sells a stranger nothing for a record of the business", async () => {
  const site = await openSite();
  const stay = await createRecord(site, "stays", { name: "Loft" });
  const rest = { title: "The rest", for: { stays: stay }, once: "rest" } as const;
  const start = startAs(site, browserOf(site, "eve").visitor);
  for (const sale of [rest, { ...rest, once: null, every: "month" } as const])
    await expect(start(sale)).rejects.toMatchObject({
      code: "invalid",
      fix: expect.stringContaining("site.system.payments.start"),
    });
});

it("changes nothing about the buyer of a bill that somebody else starts again", async () => {
  const site = await openSite();
  const horse = crypto.randomUUID();
  const save = site.ask<ImportCall>();
  const importHorse = async (account: string) => {
    const entry = {
      id: horse,
      account,
      languages: [
        {
          language: "en-GB",
          values: { name: "Moor" },
          seo: { title: null, description: null },
          oldPaths: [],
        },
      ],
    };
    expect(
      await save("import.save", {
        collection: "horses",
        run: crypto.randomUUID(),
        entries: [{ entry, source: JSON.stringify(entry) }],
      }),
    ).toEqual([null]);
  };
  await importHorse("asha@home.example");
  const shoes = { title: "Shoes", for: { horses: horse }, once: "shoes" } as const;
  const [asha, ben] = [browserOf(site, "asha"), browserOf(site, "ben")];
  const bill = await asha.start(shoes);
  await importHorse("ben@home.example");
  expect(await ben.start({ ...shoes, amount: 1500, email: "ben@home.example" })).toEqual(bill);
  expect(await ben.payment(bill.id)).toBeNull();
  expect(await asha.payment(bill.id)).toMatchObject({
    buyer: { email: "asha@home.example" },
    // The new price comes from the site's code.
    amount: { $money: [1500, "GBP"] },
  });

  // The business wrote to Ben, and he asks for it again.
  const saddle = { ...shoes, title: "Saddle", once: "saddle" };
  const sent = await business(site).start({ ...saddle, email: "ben@home.example" });
  expect(await ben.start(saddle)).toEqual(sent);
  expect(await ben.payment(sent.id)).toMatchObject({ accountId: "ben" });
});

it("gives nothing back for a record that belongs to somebody else by now", async () => {
  const site = await openSite();
  const ann = browserOf(site, "ann");
  const id = await ann.buy({ title: "A horse", creates: { horses: [{ name: "Star" }] } });
  const [horse] = await listOf(site, "horses");
  assert.isDefined(horse);
  // Imports can only reassign records they created. This one came from the checkout.
  const transfer = (owner: string) =>
    site.during(
      Effect.flatMap(
        Database,
        ({ sql }) => sql`UPDATE records_horses SET account_id = ${owner} WHERE id = ${horse.id}`,
      ),
    );
  await transfer("ben");
  await expect(ann.refund(id)).rejects.toMatchObject({ code: "not_found" });
  expect(await listOf(site, "horses")).toMatchObject([{ id: horse.id, accountId: "ben" }]);
  expect(await site.bank.refunds()).toEqual([]);
  await transfer("ann");
  await ann.refund(id);
  await site.settleDown();
  expect(await site.bank.refunds()).toMatchObject([{ minorUnits: 1000, fails: false }]);
  expect(await listOf(site, "horses")).toEqual([]);
});

it("sells nothing that names what belongs to somebody else", async () => {
  const site = await openSite();
  const horse = await createRecord(site, "horses", { name: "Rex", accountId: "asha" });
  // Its ID is in the address of the file, so somebody can know it.
  const paper = { $stored: { id: "her-passport" } };
  const ride = (values: Record<string, Json>) =>
    ({ title: "A ride", email: "x@home.example", creates: { rides: [values] } }) as const;

  for (const other of [browserOf(site, "tom"), browserOf(site, null, "guest-1")]) {
    // It sounds the same as for a horse that doesn't exist.
    const gone = await other.start(ride({ horseId: "gone" })).catch((error: Error) => error);
    expect(gone).toMatchObject({ code: "invalid", fields: ["horseId"] });
    await expect(other.start(ride({ horseId: horse }))).rejects.toEqual(gone);
    await expect(other.start(ride({ paper }))).rejects.toMatchObject({ fields: ["paper"] });
  }
  await browserOf(site, "asha").buy(ride({ horseId: horse }));
  expect(await listOf(site, "rides")).toMatchObject([{ horseId: horse }]);
});

it("lets a visitor see and give back only what is theirs", async () => {
  const site = await openSite();
  const as = ({ visitor }: ReturnType<typeof browserOf>) => ({ visitor });
  const theirs = { code: "not_found" };
  const anna = browserOf(site, null, "guest-1");
  const eve = browserOf(site, "eve", "guest-2");
  const paid = await anna.buy({
    title: "A class",
    email: "anna@home.example",
    creates: { bookings: [{ day: "2027-05-01" }] },
  });
  const [booking] = await listOf(site, "bookings");
  const record = { bookings: booking?.id ?? "" };

  expect(await site.call("payments.list", { record }, as(eve))).toEqual([]);
  for (const what of [paid, record]) await expect(eve.refund(what)).rejects.toMatchObject(theirs);
  // Somebody who only pays a bill for a record of the business can't cancel it.
  const stay = await createRecord(site, "stays", { name: "Loft" });
  const bill = { title: "The rest", for: { stays: stay }, once: "rest" } as const;
  await eve.buy({ ...bill, email: "eve@home.example" });
  await expect(eve.refund({ stays: stay })).rejects.toMatchObject(theirs);

  const horse = await createRecord(site, "horses", { name: "Moor", accountId: "asha" });
  const asha = browserOf(site, "asha");
  const shoes = { title: "New shoes", for: { horses: horse }, once: "shoes" } as const;
  // Nobody else can name her horse in a page, so the business makes the bill that Anna pays.
  await expect(eve.start(shoes)).rejects.toMatchObject(theirs);
  await expect(anna.start(shoes)).rejects.toMatchObject({ code: "signed_out" });
  const { id, url } = await business(site).start({ ...shoes, email: "anna@home.example" });
  const bills = (who: typeof asha) =>
    site.call("payments.bills", { record: { horses: horse } }, as(who));
  expect(await bills(asha)).toMatchObject([{ title: "New shoes" }]);
  expect(await bills(eve)).toEqual([]);
  await anna.payAt(url);
  const forHorse = { record: { horses: horse } };
  // The owner sees that it is paid, and not who did it.
  await site.bank.feel({ refunds: "refused" });
  await site.call("payments.refund", {
    payment: id,
    record: null,
    amount: money(200),
    keep: true,
    once: "shoes",
  });
  await site.settleDown();
  expect(await site.call("payments.list", forHorse, as(asha))).toEqual([
    {
      id,
      title: "New shoes",
      amount: money(1000),
      status: "paid",
      refunded: money(200),
      confirmed: money(0),
      goingBack: money(200),
      disputed: money(0),
      paidAt: expect.anything(),
      buyer: null,
    },
  ]);
  expect(await site.call("payments.list", forHorse, as(eve))).toEqual([]);

  // She signs in, and what she bought before is hers there too.
  await site.during(move("guest-1", "anna"));
  const signedIn = browserOf(site, "anna");
  expect(await site.call("payments.list", { record }, as(signedIn))).toMatchObject([{ id: paid }]);
  await signedIn.refund(record);
  await site.settleDown();
  expect(await listOf(site, "bookings")).toEqual([]);
  expect(await signedIn.payment(paid)).toMatchObject({ status: "refunded" });
});

it("keeps what a guest bought from whoever signs in next on that computer", async () => {
  const site = await openSite();
  const anna = browserOf(site, null, "the-library");
  const sale = { title: "A gift", every: "month", email: "anna@elsewhere.example" } as const;
  const id = await anna.buy(sale);
  await site.during(move("the-library", "ben"));
  const [plan] = await anna.plans();
  const ben = browserOf(site, "ben", "the-library");
  expect(await ben.payment(id)).toBeNull();
  expect(await ben.plans()).toEqual([]);
  await expect(
    site.call("payments.cancel", { id: plan?.id ?? "" }, { visitor: ben.visitor }),
  ).rejects.toMatchObject({ code: "not_found" });
  // The browser itself still finds it, as before anybody signed in.
  expect(await anna.payment(id)).toMatchObject({ status: "paid" });
});

it("starts a purchase of their own for whoever signs in next on that computer", async () => {
  const site = await openSite();
  const course = { title: "A class", creates: { bookings: [{ day: "2027-05-01" }] } } as const;
  const anna = browserOf(site, null, "the-library");
  const hers = await anna.start({ ...course, email: "anna@elsewhere.example" });
  const ben = browserOf(site, "ben", "the-library");
  const his = await ben.start(course);
  expect(his.id).not.toBe(hers.id);
  // Starting it again doesn't tie it to the computer either.
  expect(await ben.start(course)).toEqual(his);
  expect(await anna.payment(his.id)).toBeNull();
  await anna.payAt(hers.url);
  await ben.payAt(his.url);
  expect(await anna.payment(hers.id)).toMatchObject({ status: "paid" });
  expect(await ben.payment(his.id)).toMatchObject({ status: "paid" });
});

it("stops the subscriptions of an account that is deleted, and keeps the books", async () => {
  const site = await openSite();
  const asha = browserOf(site, "asha");
  const id = await asha.buy({ title: "Membership", every: "month", opens: { videos: "all" } });
  const open = await asha.start({ title: "A course", opens: { courses: "ragas" } });
  await site.during(tell(accounts, "erased", { account: "asha", addresses: [] }));
  await site.settleDown();
  expect(site.events.map(({ name }) => name)).toContain("subscription.ended");
  await site.advance(40 * day);
  expect(await site.bank.payments()).toHaveLength(1);
  expect(await site.call("payments.get", { id })).toMatchObject({ status: "paid" });
  expect((await asha.get(open.url)).text).toContain("This payment was cancelled");
});

it("gives nobody new what a deleted guest paid with the same address", async () => {
  const site = await openSite();
  const email = "bea@home.example";
  await browserOf(site, null, "the-library").buy({ title: "Choir", email });
  const about = { accountId: "bea" };
  expect(await site.staff("money.about", { about })).toHaveProperty("payments.length", 1);

  await site.during(tell(accounts, "erased", { account: "bea-before", addresses: [email] }));
  expect(await site.staff("money.about", { about })).toMatchObject({ paid: [], payments: [] });
  expect(
    await site.staff("money.payments", { search: email, show: "all", cursor: null }),
  ).toHaveProperty("items.length", 0);
});

it("writes to a new address, and closes the links that the old mailbox has", async () => {
  const site = await openSite();
  const [before, now] = ["asha@home.example", "asha@work.example"];
  const plan = { title: "The club", every: "month", amount: 1200, email: before } as const;
  const asha = browserOf(site, "asha");
  await asha.buy(plan);
  // On another computer, without signing in.
  const library = browserOf(site, null, "the-library");
  const bought = await library.buy({ ...plan, title: "Choir" });
  const open = await library.start({ title: "A gift", email: before });
  await site.settleDown();
  const links = [...(await asha.plans()), ...(await library.plans())].map(
    ({ manageUrl }) => manageUrl,
  );
  expect(links).toHaveLength(2);

  const change = { account: "asha", before, now };
  await site.during(tell(accounts, "readdressed", { ...change, proven: before }));
  for (const link of links) expect((await library.get(link)).status).toBe(404);
  expect(await asha.payment(bought)).toMatchObject({ status: "paid" });
  // Nobody has bought this yet, and somebody may be paying for it at this moment.
  expect((await library.get(open.url)).status).toBe(200);
  const [mine] = await asha.plans();
  expect((await asha.get(mine?.manageUrl ?? "")).status).toBe(200);
  const sent = site.emails.length;
  await site.advance(32 * day);
  expect(new Set(site.emails.slice(sent).map(({ to }) => to))).toEqual(new Set([now]));
});

it("leaves to a stranger what they bought with an address that staff only correct", async () => {
  const site = await openSite();
  const stranger = browserOf(site, null, "the-library");
  const id = await stranger.buy({ title: "A gift", email: "asha@home.example" });
  const [before, now] = ["asha@home.example", "asha@work.example"];
  await site.during(tell(accounts, "readdressed", { account: "asha", before, now, proven: null }));
  expect(await browserOf(site, "asha").payment(id)).toBeNull();
  expect(await stranger.payment(id)).toMatchObject({ status: "paid" });
});

const gift = { title: "A gift", email: "asha@home.example" } as const;
const plan = { ...gift, title: "The club", every: "month" } as const;
it.each([
  { purchase: "no purchase", owner: "account", moves: "never" },
  { purchase: "payment", owner: "account", moves: "always" },
  { purchase: "subscription", owner: "account", moves: "always" },
  { purchase: "open sale", owner: "account", moves: "always" },
  { purchase: "payment", owner: "guest", moves: "verified" },
  { purchase: "subscription", owner: "guest", moves: "verified" },
  { purchase: "open sale", owner: "guest", moves: "never" },
])(
  "reports the effect of changing an address for $owner with $purchase",
  async ({ purchase, owner, moves }) => {
    for (const proven of [gift.email, null]) {
      const site = await openSite();
      const buyer =
        owner === "account" ? browserOf(site, "asha") : browserOf(site, null, "the-library");
      if (purchase === "open sale") await buyer.start(gift);
      if (purchase === "payment") await buyer.buy(gift);
      if (purchase === "subscription") await buyer.buy(plan);
      const opened = await site.during(tell(accounts, "opens", { account: "asha", proven }));
      const shouldMove = moves === "always" || (moves === "verified" && proven !== null);
      expect(opened.flat().map(({ needs }) => needs)).toEqual(shouldMove ? ["payments.read"] : []);
      const now = "hal@home.example";
      await site.during(
        tell(accounts, "readdressed", { account: "asha", proven, before: gift.email, now }),
      );
      const { items } = await site.staff("money.payments", {
        search: "",
        show: "all",
        cursor: null,
      });
      const email = shouldMove ? now : gift.email;
      expect(items.map(({ buyer }) => buyer.email)).toEqual(
        purchase === "no purchase" ? [] : [email],
      );
      const plans = await site.staff("money.memberships", {
        search: "",
        show: "running",
        cursor: null,
      });
      expect(plans.items.map(({ buyer }) => buyer.email)).toEqual(
        purchase === "subscription" ? [email] : [],
      );
    }
  },
);

it("keeps the payer's history without the name on somebody else's bill", async () => {
  const site = await openSite();
  const email = "ann@home.example";
  const { url } = await business(site).start({
    title: "Course",
    buyer: { name: "Ann Student", email, place: null },
  });
  await browserOf(site, "eve").payAt(url);
  const eve = { account: "eve", addresses: ["eve@home.example"] };
  const copy = await site.during(tell(accounts, "copied", eve));
  expect(JSON.stringify(copy)).not.toContain("Ann Student");
  await site.during(tell(accounts, "erased", { account: "ann", addresses: [email] }));
  const attempts = await site.rows("SELECT payer FROM payments_attempts");
  expect(JSON.stringify(attempts)).not.toContain("Ann Student");
  expect(JSON.stringify(attempts)).toContain("eve@home.example");
});
