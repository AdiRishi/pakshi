import type { AppUser, Json } from "@repo/definition/wire";
import * as Struct from "effect/Struct";
import { assert, expect, it } from "vitest";

import { rows } from "../support/database.ts";
import {
  askAsSite,
  handlersSeen,
  onSite,
  openAsOwner,
  openSite,
  settle,
  siteOf,
  studioAddress,
  type Studio,
} from "../support/studio.ts";
import { openVisitor } from "../support/visitor.ts";
import { openDeployer } from "./deployer.ts";

const stable = siteOf({
  accounts: { join: "anyone", signInWith: ["email"], fields: {} },
  payments: { currencies: { GBP: "stripe" } },
  handlers: {
    events: ["account.deleted", "subscription.ended"].map((event) => ({ event, name: "Hear it" })),
    jobs: [],
    actions: [],
    reports: [],
    workflows: [],
  },
  collections: {
    courses: { made: "content", fields: { title: { kind: "text" } } },
    horses: {
      made: "records",
      owned: true,
      whenAccountDeleted: "delete",
      fields: { name: { kind: "text" } },
    },
  },
});

const appSchool = siteOf({
  ...stable,
  pages: { signIn: "/login" },
  accounts: { join: "app", fields: {}, signInWith: [] },
});

const withoutPayments = Struct.omit(stable, ["payments"]);

/** The site asks for a place in the stable, every month: for a visitor who is signed in, or by itself. */
async function startPlace(more: { readonly [key: string]: Json }, session?: string | AppUser) {
  const sale = {
    title: "Stable",
    amount: { $money: [1000, "GBP"] },
    returnTo: "/thanks",
    cameFrom: "/",
    buyer: { name: null, email: null, place: null },
    taxCode: null,
    times: null,
    metadata: {},
    creates: null,
    opens: null,
    until: null,
    every: "month",
    first: null,
    for: null,
    once: null,
    ...more,
  };
  const answer = await askAsSite("payments.start", sale, null, session);
  return answer.json<{ ok?: { id: string; url: string }; refused?: { code: string } }>();
}

it("makes no bill that the owner of a record couldn't sign in to pay", async () => {
  await openSite(stable);
  const olga = await openAsOwner("Olga");
  const { id, version } = await olga.call("accounts.create", {
    person: { name: "Ines", phone: "+230 5123 4567" },
    invite: false,
  });
  await olga.call("records.create", {
    collection: "horses",
    id: "kestrel",
    values: { name: "Kestrel", accountId: id },
  });
  const forKestrel = { for: { horses: "kestrel" } };
  expect(await startPlace(forKestrel)).toMatchObject({ refused: { code: "cannot_pay" } });
  await olga.call("accounts.change", { id, version, values: { email: "ines@home.example" } });
  expect(await startPlace(forKestrel)).toMatchObject({ ok: {} });
});

async function payForPlace(more: { readonly [key: string]: Json }) {
  const live = await openSite(stable);
  const olga = await openAsOwner("Olga");
  const { id: accountId } = await olga.call("accounts.create", {
    person: { email: "ines@home.example" },
    invite: false,
  });
  const deployer = await openDeployer(studioAddress);
  const signedIn = await deployer.post(
    "/simulation/sign-in",
    JSON.stringify({ account: accountId }),
  );
  const session = await signedIn.json<string>();
  const { ok } = await startPlace(more, session);
  assert.isDefined(ok);
  await deployer.post("/simulation/pay", JSON.stringify({ url: ok.url, outcome: "paid" }));
  await settle();
  return { live, olga, accountId, deployer, session, payment: ok.id };
}

it("shows staff in a preview who collects each renewal, and offers a pause only where it works", async () => {
  await openSite({
    ...stable,
    payments: { currencies: { GBP: "stripe", INR: "razorpay", MUR: "mips" } },
  });
  const olga = await openAsOwner("Olga");
  const deployer = await openDeployer(studioAddress);
  for (const [currency, amount] of [
    ["GBP", 1200],
    ["INR", 49_900],
    ["MUR", 150_000],
  ] as const) {
    const buyer = { name: null, email: "ines@home.example", place: null };
    const { ok } = await startPlace({
      title: currency,
      every: "week",
      amount: { $money: [amount, currency] },
      buyer,
    });
    assert.isDefined(ok);
    await deployer.post("/simulation/pay", JSON.stringify({ url: ok.url, outcome: "paid" }));
  }
  await settle();
  const listed = async () => {
    const asked = { search: null, show: "running", cursor: null } as const;
    const { items } = await olga.call("money.memberships", asked);
    const all = await Promise.all(items.map(({ id }) => olga.call("money.membership", { id })));
    return new Map(all.map((one) => [one.title, one]));
  };
  const plans = await listed();
  expect(plans.get("GBP")).toMatchObject({
    provider: "Stripe",
    renewal: "provider",
    next: { what: "collect", by: "provider" },
    canPause: false,
  });
  expect(plans.get("INR")).toMatchObject({
    provider: "Razorpay",
    renewal: "automatic",
    next: { what: "charge", by: "pakshi" },
    canPause: true,
  });
  expect(plans.get("MUR")).toMatchObject({
    provider: "mIPS",
    renewal: "by_link",
    next: { what: "remind", by: "buyer" },
    card: null,
    canPause: true,
  });

  const paidUntil = plans.get("GBP")?.paidUntil ?? 0;
  const later = JSON.stringify({ to: paidUntil + 3_600_000 });
  expect((await deployer.post("/simulation/advance", later)).ok).toBe(true);
  const renewed = (await listed()).get("GBP");
  expect(renewed?.paidUntil).toBeGreaterThan(paidUntil);
  expect(renewed?.payments).toMatchObject([{ standing: "paid" }, { standing: "paid" }]);
  expect(await olga.call("money.alerts", {})).toEqual([]);
});

it("refuses to remove payments while a riding membership renews in GBP", async () => {
  const { live, deployer, session } = await payForPlace({ every: "month" });
  const plans = await askAsSite("payments.subscriptions", { accountId: null }, null, session);
  expect(await plans.json()).toMatchObject({ ok: [{ renewal: "provider" }] });

  const refused = await deployer.post("/deploy/prepare", JSON.stringify(withoutPayments));
  expect(refused.status).toBe(422);
  expect(await refused.json()).toMatchObject({ refused: expect.stringContaining("GBP") });
  expect(await (await deployer.get("/deploy/status")).json()).toMatchObject({ live });
});

it("copies business billing for a member's payment and renewal plan without an invoice", async () => {
  const billing = {
    kind: "business",
    name: "Valley Riding School",
    place: {
      line1: "4 Mill Street",
      line2: "",
      city: "Leeds",
      country: "GB",
      region: "",
      postcode: "LS1 4AB",
    },
    taxNumber: { name: "VAT", number: "GB123456789" },
    otherNumbers: [],
  };
  const { olga, accountId } = await payForPlace({
    buyer: { email: "ines@home.example", name: "Ines", place: null, billing },
  });
  const { version } = await olga.call("accounts.open", { id: accountId });
  const { data } = await olga.call("accounts.copy", { id: accountId, version });
  expect(data).toMatchObject({ payments: [{ billing }], subscriptions: [{ billing }] });
});

it("exports a student's paid lesson after the riding school removes payments", async () => {
  const { olga, accountId, payment, deployer } = await payForPlace({
    every: null,
    title: "Riding lesson",
  });
  const live = await openSite(withoutPayments);
  expect(await (await deployer.get("/deploy/status")).json()).toMatchObject({ live });

  const { version } = await olga.call("accounts.open", { id: accountId });
  const { data } = await olga.call("accounts.copy", { id: accountId, version });
  expect(data).toMatchObject({
    payments: [
      { id: payment, title: "Riding lesson", state: "paid", amount: 1000, currency: "GBP" },
    ],
  });
});

it("ends a subscription once when its owner goes, together with the record that it made", async () => {
  const { olga, accountId } = await payForPlace({ creates: { horses: [{ name: "Kestrel" }] } });
  const { items } = await olga.call("money.memberships", {
    search: null,
    show: "running",
    cursor: null,
  });
  expect(items).toMatchObject([{ state: "active" }]);
  const [plan] = items;
  assert.isDefined(plan);
  const membership = () => olga.call("money.membership", { id: plan.id });
  const active = await membership();
  expect(active).toMatchObject({ accountId, madeRecord: true });
  const horse = active.record;
  assert.isNotNull(horse);
  expect((await olga.call("records.open", horse)).record).toMatchObject({
    account: { id: accountId },
    values: { name: "Kestrel" },
  });

  const { version } = await olga.call("accounts.open", { id: accountId });
  const { data } = await olga.call("accounts.copy", { id: accountId, version });
  expect(data).toMatchObject({
    payments: [{ title: "Stable", amount: 1000, currency: "GBP" }],
    subscriptions: [{ title: "Stable", every: "month" }],
  });
  const before = (await handlersSeen()).length;
  await olga.call("accounts.delete", { id: accountId });
  await settle();
  for (const table of [
    "payments",
    "payments_attempts",
    "payments_subscriptions",
    "pretend_bank",
    "email_simulated",
  ]) {
    expect(JSON.stringify(await rows(`SELECT * FROM ${table}`))).not.toContain("ines@home.example");
  }
  expect(await membership()).toMatchObject({ state: "over", next: null, accountId: null });
  await expect(olga.call("records.open", horse)).rejects.toMatchObject({ code: "not_found" });
  expect((await handlersSeen()).slice(before).toSorted()).toEqual([
    "event:account.deleted:Hear it",
    "event:subscription.ended:Hear it",
  ]);
});

it("takes back every bill of staff that somebody has chosen, and none of the website", async () => {
  await openSite(stable);
  const olga = await openAsOwner("Olga");
  const ask = async (title: string) => {
    const buyer = { name: "Ines", email: null };
    const bill = { title, amount: { $money: [1000, "GBP"] } as const, buyer, language: null };
    return (await olga.call("money.ask", { ...bill, due: null, sends: false, once: title })).id;
  };
  const hay = await ask("Hay");
  await ask("Straw");
  await olga.call("accounts.create", {
    person: { name: "Ines", email: "ines@home.example" },
    invite: false,
  });
  const [ines] = (await olga.call("accounts.list", { search: "ines", cursor: null })).items;
  await olga.call("records.create", {
    collection: "horses",
    id: "kestrel",
    values: { name: "Kestrel", accountId: ines?.id ?? "" },
  });
  await startPlace({ every: null, title: "Shoes", for: { horses: "kestrel" }, once: "shoes" });
  const list = { search: null, show: "bills" };
  const bills = { search: null, show: "bills", cursor: null, total: true } as const;
  expect((await olga.call("money.payments", bills)).total).toBe(3);
  // Somebody pays one in the moment when Olga has the question on her screen.
  const cash = { payment: hay, way: "cash", day: "2026-12-01", buyer: null } as const;
  const open = { list, ids: [hay] as const };
  await olga.call("money.record", cash);
  expect(
    await olga.callMany("money.take_bill_back", {}, open, { id: crypto.randomUUID() }),
  ).toMatchObject({ done: 0, refused: [{ message: expect.stringContaining("paid already") }] });
  const { seen } = await olga.call("money.payments", bills);
  const all = { list, total: 2, seen: seen ?? "", except: [] };
  const taken = await olga.callMany("money.take_bill_back", {}, all, { id: crypto.randomUUID() });
  expect(taken).toMatchObject({ done: 1, refused: [{ name: "Shoes" }] });
  const { items } = await olga.call("money.payments", { ...list, show: "bills", cursor: null });
  expect(items.map(({ title }) => title)).toEqual(["Shoes"]);
});

async function payBillAs(url: string, email: string) {
  const payer = openVisitor();
  await payer.visit("/sign-in/code", await payer.requestCode(email));
  const session = payer.session();
  assert.isDefined(session);
  const path = new URL(url).pathname;
  const headers = { Cookie: `__Host-pakshi-session=${session}` };
  const fields: Record<string, string> = {};
  await new HTMLRewriter()
    .on('input[type="hidden"]', {
      element(input) {
        const name = input.getAttribute("name");
        const value = input.getAttribute("value");
        if (name && value !== null) fields[name] = value.replaceAll("&quot;", '"');
      },
    })
    .transform(await onSite(path, { headers }))
    .text();
  const checkout = await payer.visit(path.slice("/pakshi".length), fields);
  const html = await checkout.text();
  const bank = /\/pakshi(\/pretend\/[\w-]+)/u.exec(html)?.[1];
  assert.isDefined(bank);
  const paid = await payer.visit(bank, { way: "pay" });
  const back = paid.headers.get("Location");
  assert.isNotNull(back);
  await onSite(new URL(back).pathname, { headers });
  await settle();
  return session;
}

it("gives the course to the person on the bill when another visitor pays", async () => {
  await openSite(stable);
  const olga = await openAsOwner("Olga");
  const { ok } = await startPlace({
    every: null,
    opens: { courses: "all" },
    buyer: { name: "Ann", email: "Ann@home.example", place: null },
  });
  assert.isDefined(ok);
  const people = async () =>
    (await olga.call("accounts.list", { search: null, cursor: null })).items;
  expect(await people()).toEqual([]);

  const session = await payBillAs(ok.url, "eve@home.example");
  const students = await people();
  const ann = students.find(({ email }) => email === "ann@home.example");
  const eve = students.find(({ email }) => email === "eve@home.example");
  assert.isDefined(ann);
  assert.isDefined(eve);
  expect(await olga.call("accounts.open", { id: ann.id })).toMatchObject({
    name: "Ann",
    hasSignedIn: false,
  });
  expect(await olga.call("access.list", { accountId: ann.id })).toMatchObject([
    { collection: "courses", opens: "all", because: "payment" },
  ]);
  expect(await olga.call("access.list", { accountId: eve.id })).toEqual([]);
  const receipt = await askAsSite("payments.get", { id: ok.id }, null, session);
  expect(await receipt.json()).toMatchObject({ ok: { status: "paid", buyer: null } });
});

async function payInCash(staff: Studio, sale: Parameters<typeof startPlace>[0]) {
  const { ok } = await startPlace({ ...sale, every: null });
  assert.isDefined(ok);
  await staff.call("money.record", {
    payment: ok.id,
    way: "cash",
    day: new Date().toISOString().slice(0, 10),
    buyer: null,
  });
  return ok.id;
}

const buyCourse = (staff: Studio, email: string) =>
  payInCash(staff, {
    title: "Riding course",
    opens: { courses: "all" },
    buyer: { name: "Ines", email, place: null },
  });

it("keeps a guest's paid course and notes on the existing app account after verification", async () => {
  await openSite({
    ...stable,
    pages: { signIn: "/login" },
    accounts: { join: "app", fields: { school: { kind: "text", optional: true } }, signInWith: [] },
  });
  const user = { id: "user_ines", email: "ines@home.example", emailVerified: false };
  const canOpen = async (who: AppUser) =>
    (await askAsSite("access.has", { collection: "courses", id: "art" }, null, who)).json();
  expect(await canOpen(user)).toEqual({ ok: false });
  const staff = await openAsOwner();
  const payment = await buyCourse(staff, user.email);
  expect(await canOpen(user)).toEqual({ ok: false });
  const people = async () =>
    (await staff.call("accounts.list", { search: user.email, cursor: null })).items;
  const matches = await people();
  const guest = matches.find((who) => !who.hasAccount);
  const account = matches.find((who) => who.userId === user.id);
  assert.isDefined(guest);
  assert.isDefined(account);
  const about = { kind: "person", collection: null, id: guest.id } as const;
  const { version } = await staff.call("accounts.open", { id: guest.id });
  await staff.call("accounts.change", {
    id: guest.id,
    version,
    values: { school: "École du Nord" },
  });
  const text = "Collects the course book on Monday.";
  await staff.call("notes.write", { about, text });

  const verified = { ...user, emailVerified: true };
  expect(await canOpen(verified)).toEqual({ ok: true });
  expect(await people()).toMatchObject([{ id: account.id }]);
  const member = await staff.call("accounts.open", { id: account.id });
  const { data } = await staff.call("accounts.copy", { id: account.id, version: member.version });
  expect(data).toMatchObject({
    payments: [
      { id: payment, title: "Riding course", state: "paid", amount: 1000, currency: "GBP" },
    ],
    access: [{ collection: "courses", entry: "all", kind: "payment" }],
    notes: [{ text }],
  });
  const atSchool = await staff.call("accounts.list", {
    search: "USER_INES",
    where: { school: { contains: "ecole" } },
    cursor: null,
  });
  expect(atSchool.items).toMatchObject([{ id: account.id }]);
  expect(await staff.call("notes.list", { about: { ...about, id: account.id } })).toMatchObject([
    { text },
  ]);
  expect(await canOpen({ ...verified, id: "user_other" })).toEqual({ ok: false });
  expect(await canOpen({ ...verified, email: "new@home.example" })).toEqual({ ok: true });
});

it("keeps a guest journal in the owner's export when the school removes journals before verification", async () => {
  const school = await openSite({
    ...appSchool,
    collections: {
      ...appSchool.collections,
      journals: {
        made: "records",
        owned: true,
        whenAccountDeleted: "delete",
        fields: { entry: { kind: "text", private: true } },
      },
    },
  });
  const staff = await openAsOwner();
  const ines = { id: "user_ines", email: "ines@school.example", emailVerified: false };
  const lou = { id: "user_lou", email: "lou@home.example", emailVerified: true };
  const sync = async (user: typeof ines, release: number) => {
    const response = await askAsSite("accounts.sync", user, null, null, release);
    const { ok } = await response.json<{ ok: { id: string } }>();
    return ok.id;
  };
  const inesId = await sync(ines, school);
  const louId = await sync(lou, school);
  const course = await buyCourse(staff, ines.email);
  const { items } = await staff.call("accounts.list", { search: ines.email, cursor: null });
  const guest = items.find((person) => !person.hasAccount);
  assert.isDefined(guest);
  const write = (accountId: string, entry: string) =>
    staff.call("records.create", {
      collection: "journals",
      id: crypto.randomUUID(),
      values: { accountId, entry },
    });
  await write(guest.id, "First ride");
  await write(louId, "Jump practice");

  const retired = await openSite(appSchool);
  const verified = { ...ines, emailVerified: true };
  expect(await sync(verified, retired)).toBe(inesId);
  await sync({ ...verified, email: "ines@home.example" }, retired);
  await sync({ ...lou, email: ines.email }, retired);

  const copy = async (id: string) => {
    const { version } = await staff.call("accounts.open", { id });
    return (await staff.call("accounts.copy", { id, version })).data;
  };
  expect(await copy(inesId)).toMatchObject({
    person: { userId: ines.id, email: "ines@home.example" },
    records: { journals: [{ fields: { entry: "First ride" } }] },
    payments: [{ id: course }],
  });
  expect(await copy(louId)).toMatchObject({
    person: { userId: lou.id, email: ines.email },
    records: { journals: [{ fields: { entry: "Jump practice" } }] },
    payments: [],
  });
});

it("includes every merged guest ID in backup erasures when the app deletes a user", async () => {
  await openSite(appSchool);
  const staff = await openAsOwner();
  const deployer = await openDeployer(studioAddress);
  const user = { id: "user_ines", email: "ines@home.example", emailVerified: false };
  const created = await askAsSite("accounts.sync", user, null);
  const { ok: account } = await created.json<{ ok: { id: string } }>();
  const claimCourse = async (email: string) => {
    await buyCourse(staff, email);
    const { items } = await staff.call("accounts.list", { search: email, cursor: null });
    const guest = items.find((person) => !person.hasAccount);
    assert.isDefined(guest);
    const verified = await askAsSite(
      "accounts.sync",
      { ...user, email, emailVerified: true },
      null,
    );
    expect(await verified.json()).toMatchObject({ ok: { id: account.id } });
    return guest.id;
  };
  const home = await claimCourse(user.email);
  const school = await claimCourse("ines@school.example");
  const before = (await handlersSeen()).length;
  await askAsSite("accounts.delete_user", { userId: user.id }, null);
  const erased = await deployer.get("/deploy/backup/erased");
  const { accounts } = await erased.json<{ accounts: string[] }>();
  expect(accounts.toSorted()).toEqual([account.id, home, school].toSorted());
  await settle();
  expect((await handlersSeen()).slice(before)).toEqual(["event:account.deleted:Hear it"]);
});

it.each([
  ["a", "b"],
  ["b", "a"],
])(
  "removes a guest buyer's details on restore with guest ID %s and app ID %s",
  async (guestId, appId) => {
    await openSite(appSchool);
    const staff = await openAsOwner();
    const email = "ines@home.example";
    const kit = (name: string, address: string) =>
      payInCash(staff, { title: "Clay kit", buyer: { name, email: address, place: null } });
    const ines = await kit("Ines", email);
    const lou = await kit("Lou", "lou@home.example");

    // The backup predates verification. Both profiles have the address, but the kit has only the email.
    await rows(
      `INSERT INTO accounts (id, user_id, email, may_sign_in, created_at, updated_at)
       VALUES (?, NULL, ?, 0, datetime('now'), datetime('now')),
              (?, 'user_ines', ?, 1, datetime('now'), datetime('now'))`,
      guestId,
      email,
      appId,
      email,
    );
    await rows("INSERT INTO accounts_erased VALUES (?), (?)", guestId, appId);
    await rows("CREATE TABLE pakshi_restored (id TEXT)");
    await openSite(appSchool);

    expect(await staff.call("money.payment", { id: ines })).toMatchObject({
      standing: "paid",
      amount: { $money: [1000, "GBP"] },
      buyer: { name: null, email: null },
    });
    expect(await staff.call("money.payment", { id: lou })).toMatchObject({
      buyer: { name: "Lou", email: "lou@home.example" },
    });
  },
);

it("keeps a plan and its payments with the app user after an address change", async () => {
  await openSite(appSchool);
  const user = { id: "user_ann", email: "ann@home.example", emailVerified: true };
  const { ok } = await startPlace({}, user);
  const deployer = await openDeployer(studioAddress);
  await deployer.post("/simulation/pay", JSON.stringify({ url: ok?.url ?? "", outcome: "paid" }));
  const plans = async (who: AppUser) =>
    (await askAsSite("payments.subscriptions", { accountId: null }, null, who)).json();
  const payments = async (who: AppUser) =>
    (
      await askAsSite(
        "payments.all",
        { accountId: null, from: null, until: null, cursor: null },
        null,
        who,
      )
    ).json();

  const moved = { ...user, email: "new@home.example" };
  await askAsSite("accounts.sync", moved, null);
  const other = { ...user, id: "user_ines" };
  expect(await plans(other)).toEqual({ ok: [] });
  expect(await payments(other)).toMatchObject({ ok: { items: [] } });
  expect(await plans(moved)).toMatchObject({ ok: [{ title: "Stable" }] });
  expect(await payments(moved)).toMatchObject({
    ok: { items: [{ buyer: { email: moved.email } }] },
  });
});

it("keeps a class readable when its guest student verifies their app account", async () => {
  await openSite({
    ...stable,
    pages: { signIn: "/login" },
    accounts: { join: "app", fields: {}, signInWith: [] },
    collections: {
      ...stable.collections,
      classes: {
        made: "records",
        readers: ["studentId"],
        fields: {
          studentId: { kind: "account" },
          roster: { kind: "group", fields: { leaderId: { kind: "account" } } },
        },
      },
    },
  });
  const user = { id: "user_mira", email: "mira@home.example", emailVerified: false };
  const { ok } = await startPlace({
    every: null,
    opens: { courses: "all" },
    buyer: { name: "Mira", email: user.email, place: null },
  });
  const deployer = await openDeployer(studioAddress);
  await deployer.post("/simulation/pay", JSON.stringify({ url: ok?.url ?? "", outcome: "paid" }));
  const staff = await openAsOwner();
  const [guest] = (await staff.call("accounts.list", { search: user.email, cursor: null })).items;
  await staff.call("records.create", {
    collection: "classes",
    id: "monday",
    values: { studentId: guest?.id ?? "", roster: { leaderId: guest?.id ?? "" } },
  });
  const read = async (who: AppUser) =>
    (
      await askAsSite(
        "data.get",
        {
          collection: "classes",
          by: { id: "monday" },
          language: null,
          include: [],
          withPrivate: false,
        },
        null,
        who,
      )
    ).json();
  expect(await read(user)).toEqual({ ok: null });
  const verified = { ...user, emailVerified: true };
  const current = await askAsSite("accounts.current", {}, null, verified);
  const { ok: member } = await current.json<{ ok: { id: string } }>();
  expect(await read(verified)).toMatchObject({
    ok: { id: "monday", studentId: member.id, roster: { leaderId: member.id } },
  });
});
