import { shopCollections } from "@repo/definition";
import { day, dayOf, dayRange, hour, minute } from "@repo/definition/time";
import { env } from "cloudflare:workers";
import { assert, expect, it } from "vitest";

import { rows } from "../support/database.ts";
import {
  advanceTo,
  askAsSite,
  openAsColleague,
  openAsOwner,
  openSite,
  readEmails,
  settle,
  siteOf,
  type Studio,
} from "../support/studio.ts";

const name = "crm";
const at = (status: number) => `https://crm.example.com/hooks?key=secret&status=${status}`;
const send = (body: { readonly [name: string]: string }, once: string | null = null) =>
  askAsSite("webhooks.send", { webhook: name, body, once }, null);
const deliveries = async () => (await env.SITE.fetch("https://site/deliveries")).json<unknown[]>();

const school = {
  timeZone: "UTC",
  roles: {
    desk: { label: "Front desk", can: ["people.read"] },
    technician: { label: "Technician", can: ["settings.edit"] },
  },
  accounts: { join: "anyone", signInWith: ["email"], fields: {} },
  secrets: ["CRM_KEY"],
} as const;

async function openSchool() {
  await openSite(siteOf({ ...school, webhooks: { [name]: { events: ["account.created"] } } }));
  return openAsOwner("Olga");
}

async function failures(staff: Studio) {
  const crm = (await staff.call("receivers.list", {})).find((app) => app.name === name);
  assert.isDefined(crm);
  const { items } = await staff.call("receivers.messages", {
    name,
    cursor: null,
    failedOnly: true,
  });
  return items.map(({ id, attempt }) => ({ name, id, attempt, revision: crm.revision }));
}

it("tries a service that is down for three days, tells staff, and sends again when they say so", async () => {
  const olga = await openSchool();
  const read = async () => (await olga.call("receivers.list", {}))[0];
  await olga.call("receivers.set_address", { name, address: at(500) });
  const start = Date.now();
  await send({ hello: "Asha" });
  await send({ hello: "Ravi" });
  await advanceTo(start + 2.5 * day);
  expect(await read()).toMatchObject({ waiting: 2, failed: 0 });
  await advanceTo(start + 4 * day);
  expect(await read()).toMatchObject({ waiting: 0, failed: 2 });
  expect(await deliveries()).toHaveLength(20);

  const problem = { section: "problem", opens: { place: "receiver", id: name } };
  expect(await olga.call("attention.list", {})).toContainEqual(expect.objectContaining(problem));
  const told = (await readEmails()).filter(({ text }) => text.includes("crm"));
  // The two can give up a while apart, and then staff hear of the second one a day later.
  expect(told[0]).toMatchObject({ to: "olga@site.example" });
  expect(told[0]?.text).toContain("The last answer was 500.");

  // A later one that arrives doesn't make up for those that are lost.
  await olga.call("receivers.set_address", { name, address: at(200) });
  await send({ hello: "Mira" });
  await settle();
  expect(await olga.call("attention.list", {})).toContainEqual(expect.objectContaining(problem));

  const [first, second] = await failures(olga);
  assert.isDefined(first);
  assert.isDefined(second);
  await olga.call("receivers.send_again", first);
  await expect(olga.call("receivers.dismiss", first)).rejects.toMatchObject({ code: "condition" });
  await settle();
  expect(await failures(olga)).toEqual([second]);
  await expect(olga.call("receivers.send_again", first)).rejects.toMatchObject({
    code: "condition",
  });
  await olga.call("receivers.send_again", second);
  await settle();
  expect(await read()).toMatchObject({ waiting: 0, failed: 0 });
  expect(await olga.call("attention.list", {})).not.toContainEqual(
    expect.objectContaining(problem),
  );
  // Only what happened stays, and not what was in it.
  expect(await rows("SELECT DISTINCT data, answer, state FROM pakshi_outgoing")).toEqual([
    { data: null, answer: null, state: "taken" },
  ]);
});

it("only lets the right staff retry the selected app's event with its original identity", async () => {
  const events = ["account.created"];
  await openSite(siteOf({ ...school, webhooks: { crm: { events }, archive: { events } } }));
  const owner = await openAsOwner();
  const tech = await openAsColleague(owner, "Tom", "technician");
  const desk = await openAsColleague(owner, "Edda", "desk");
  for (const app of [name, "archive"])
    await owner.call("receivers.set_address", { name: app, address: at(410) });
  await owner.call("accounts.create", { person: { email: "asha@school.example" }, invite: false });
  await settle();
  for (const app of [name, "archive"])
    await owner.call("receivers.set_address", { name: app, address: at(200) });
  const [failed] = await failures(tech);
  assert.isDefined(failed);
  for (const action of ["receivers.send_again", "receivers.dismiss"] as const) {
    await expect(desk.call(action, failed)).rejects.toMatchObject({ code: "not_allowed" });
    await expect(tech.call(action, { ...failed, name: "archive" })).rejects.toMatchObject({
      code: "condition",
    });
  }
  const before = (await deliveries()).length;
  await tech.call("receivers.send_again", failed);
  await settle();
  const { items } = await tech.call("receivers.messages", { name, cursor: null });
  expect(items).toMatchObject([{ id: failed.id, event: "account.created", state: "taken" }]);
  expect(await tech.call("receivers.messages", { name: "archive", cursor: null })).toMatchObject({
    items: [{ state: "failed" }],
  });
  const event = { id: failed.id, event: "account.created", at: items[0]?.madeAt };
  const received = await deliveries();
  expect(received.slice(0, before)).toContainEqual(event);
  expect(received.slice(before)).toEqual([event]);
});

it("refuses stale decisions after the destination changes or a retry fails again", async () => {
  const owner = await openSchool();
  await owner.call("receivers.set_address", { name, address: at(410) });
  await send({ hello: "Asha" });
  await settle();
  const [off] = await failures(owner);
  assert.isDefined(off);
  await owner.call("receivers.set_address", { name, address: at(500) });
  await expect(owner.call("receivers.send_again", off)).rejects.toMatchObject({
    code: "condition",
  });
  const [first] = await failures(owner);
  assert.isDefined(first);
  await owner.call("receivers.send_again", first);
  await advanceTo(Date.now() + 4 * day);
  for (const action of ["receivers.send_again", "receivers.dismiss"] as const)
    await expect(owner.call(action, first)).rejects.toMatchObject({ code: "condition" });
  const [later] = await failures(owner);
  assert.isDefined(later);
  await owner.call("receivers.dismiss", later);
  await expect(owner.call("receivers.send_again", later)).rejects.toMatchObject({
    code: "condition",
  });
});

it("keeps a lost message on Home until somebody says that it's fine, and then forgets it", async () => {
  const olga = await openSchool();
  const problems = async () =>
    (await olga.call("attention.list", {})).filter(({ section }) => section === "problem");
  await olga.call("receivers.set_address", { name, address: at(410) });
  await send({ hello: "Asha" });
  await settle();
  await olga.call("receivers.set_address", { name, address: at(200) });
  await advanceTo(Date.now() + 100 * day);
  await olga.signIn("sign_in.start", {
    email: "olga@site.example",
    password: "correct horse battery",
  });
  expect(await problems()).toHaveLength(1);
  const [expired] = await failures(olga);
  assert.isDefined(expired);
  await expect(olga.call("receivers.send_again", expired)).rejects.toMatchObject({
    code: "condition",
  });
  await olga.call("receivers.dismiss", expired);
  expect(await problems()).toEqual([]);
});

it("keeps the receiver until retries finish and expires the message after removal", async () => {
  const olga = await openSchool();
  await olga.call("receivers.set_address", { name, address: at(500) });
  await send({ phone: "+230 5555" });
  await settle();
  const start = Date.now();
  await expect(openSite(siteOf(school))).rejects.toThrow(/422.*crm/u);
  await advanceTo(start + 4 * day);
  await openSite(siteOf(school));
  await advanceTo(start + 40 * day);
  expect(JSON.stringify(await rows("SELECT * FROM pakshi_outgoing"))).not.toContain("5555");
  await advanceTo(start + 100 * day);
  await openSite(siteOf({ ...school, webhooks: { [name]: { events: ["account.created"] } } }));
  await olga.signIn("sign_in.start", {
    email: "olga@site.example",
    password: "correct horse battery",
  });
  expect(await olga.call("receivers.messages", { name, cursor: null })).toMatchObject({
    items: [],
  });
});

it("counts `once` only for a message that it has somewhere to send", async () => {
  const olga = await openSchool();
  await send({ order: "1" }, "order 1");
  await olga.call("receivers.set_address", { name, address: at(200) });
  for (let time = 0; time < 2; time += 1) await send({ order: "1" }, "order 1");
  await settle();
  expect(await deliveries()).toHaveLength(1);
});

it("retries each event and direct message with its original ID after losing the reply", async () => {
  const events = { "seat.taken": { fields: {} }, "seat.released": { fields: {} } };
  await openSite(siteOf({ ...school, events, webhooks: { crm: { events: Object.keys(events) } } }));
  const owner = await openAsOwner();
  await owner.call("receivers.set_address", { name, address: `${at(200)}&loseFirstReply` });
  const messages = async () =>
    (await owner.call("receivers.messages", { name, cursor: null })).items;
  const emit = (event: string, once: string) =>
    askAsSite("events.emit", { event, values: {}, once }, null);
  for (const once of ["A", "B", "B"]) {
    await emit("seat.taken", once);
    await send({}, once);
  }
  await emit("seat.released", "B");
  await settle();

  const waiting = await messages();
  expect(waiting.map(({ event }) => event ?? "direct").toSorted()).toEqual([
    "direct",
    "direct",
    "seat.released",
    "seat.taken",
    "seat.taken",
  ]);
  expect(new Set(waiting.map(({ id }) => id)).size).toBe(5);
  for (const message of waiting)
    expect(message).toMatchObject({ state: "waiting", tries: 1, status: null });
  const first = await deliveries();
  expect(first).toHaveLength(5);
  expect(first).toEqual(
    expect.arrayContaining(waiting.map(({ id, event, madeAt }) => ({ id, event, at: madeAt }))),
  );

  await advanceTo(Date.now() + hour);
  const retried = (await deliveries()).slice(first.length);
  expect(retried).toHaveLength(5);
  expect(retried).toEqual(expect.arrayContaining(first));
  expect(await messages()).toMatchObject(
    waiting.map(({ id }) => ({ id, state: "taken", tries: 2 })),
  );
});

it("keeps sending to a new address when the previous service replies 410 late", async () => {
  const owner = await openSchool();
  await owner.call("receivers.set_address", { name, address: at(410) });
  await env.SITE.fetch("https://site/hold-webhook");
  await send({ hello: "Asha" });
  const pending = settle();
  try {
    await env.SITE.fetch("https://site/webhook-received");
    await owner.call("receivers.set_address", { name, address: at(200) });
  } finally {
    await env.SITE.fetch("https://site/release-webhook");
    await pending;
  }
  await send({ hello: "Mira" });
  await settle();
  expect(await owner.call("receivers.list", {})).toMatchObject([
    { address: at(200), isOff: false, failed: 1 },
  ]);
  const { items } = await owner.call("receivers.messages", { name, cursor: null });
  expect(items).toContainEqual(expect.objectContaining({ state: "taken", status: 200 }));
});

it("stops when the app refuses further messages until an owner resumes delivery", async () => {
  const olga = await openSchool();
  await olga.call("receivers.set_address", { name, address: at(410) });
  await send({ hello: "Asha" });
  await settle();
  const before = (await deliveries()).length;
  const [failed] = await failures(olga);
  assert.isDefined(failed);
  await expect(olga.call("receivers.send_again", failed)).rejects.toMatchObject({
    code: "condition",
  });
  await send({ hello: "Ravi" }, "welcome");
  await settle();
  expect((await deliveries()).length).toBe(before);
  expect(await olga.call("receivers.list", {})).toMatchObject([{ isOff: true, failed: 1 }]);

  const resume = { name, revision: failed.revision };
  const tech = await openAsColleague(olga, "Tom", "technician");
  await expect(tech.call("receivers.resume", resume)).rejects.toMatchObject({
    code: "not_allowed",
  });
  await olga.call("receivers.resume", resume);
  await send({ hello: "Ravi" }, "welcome");
  await settle();
  expect((await deliveries()).length).toBe(before + 1);
  await expect(olga.call("receivers.resume", resume)).rejects.toMatchObject({ code: "condition" });
});

it("keeps a waiting webhook's reply through an empty cleanup and clears it on erasure", async () => {
  const shop = { deliverTo: ["GB"], fields: {} };
  await openSite(
    siteOf({
      ...school,
      payments: { currencies: { GBP: "stripe" } },
      shop,
      collections: shopCollections(shop),
      webhooks: { crm: { events: [] } },
    }),
  );
  const owner = await openAsOwner();
  const { id } = await owner.call("accounts.create", {
    person: { email: "asha@home.example" },
    invite: false,
  });
  const reply = "Contact asha@home.example";
  const messages = async () =>
    (await owner.call("receivers.messages", { name, cursor: null })).items;
  const tomorrow = dayRange(dayOf(Date.now(), "UTC"), "UTC").until;
  const cleanup = tomorrow + 3 * hour + 20 * minute;
  await advanceTo(cleanup - 30_000);
  await owner.call("receivers.set_address", {
    name,
    address: `${at(500)}&answer=${encodeURIComponent(reply)}`,
  });
  await send({ order: "42" });
  await settle();
  const waiting = { state: "waiting", status: 500, tries: 1 };
  expect(await messages()).toMatchObject([{ ...waiting, answer: reply }]);
  await advanceTo(cleanup + 5_000);
  expect(await messages()).toMatchObject([{ ...waiting, answer: reply }]);

  await owner.call("accounts.delete", { id });
  expect(await messages()).toMatchObject([{ ...waiting, answer: null }]);
  await owner.call("receivers.set_address", { name, address: at(200) });
  await advanceTo(cleanup + minute);
  expect(await messages()).toMatchObject([{ state: "taken", status: 200, tries: 2 }]);
});

it("forgets what waits for a service about a person who is erased", async () => {
  const olga = await openSchool();
  const answer = encodeURIComponent("asha@home.example is on the list already");
  await olga.call("receivers.set_address", { name, address: `${at(500)}&answer=${answer}` });
  const person = { email: "asha@home.example", name: "Asha" };
  const added = await askAsSite("accounts.add", { person, invite: null }, null);
  const { ok } = await added.json<{ ok: { id: string } }>();
  await settle();
  const list = async () => JSON.stringify(await rows("SELECT * FROM pakshi_outgoing"));
  expect(await list()).toContain("on the list already");
  await olga.call("accounts.delete", { id: ok.id });
  expect(await list()).not.toContain("asha@");
  expect(await olga.call("receivers.messages", { name, cursor: null })).toMatchObject({
    items: [{ event: "account.created", state: "dropped", status: 500, answer: null }],
  });
});

it("takes only the public address of another service, and only from an owner", async () => {
  const olga = await openSchool();
  const set = (address: string) => olga.call("receivers.set_address", { name, address });
  for (const address of [
    "http://crm.example.com/",
    "https://crm.example.com:8443/",
    "https://10.0.0.1/",
    "https://2130706433/",
    "https://[::1]/",
    "https://localhost/",
    "https://site.example/pakshi/hooks/crm",
    "https://studio.example/",
  ])
    await expect(set(address)).rejects.toMatchObject({ code: "invalid" });
  const edda = await openAsColleague(olga, "Edda", "desk");
  await expect(edda.call("receivers.list", {})).rejects.toMatchObject({ code: "not_allowed" });
  await set(at(200));
  const tom = await openAsColleague(olga, "Tom", "technician");
  await expect(
    tom.call("receivers.set_address", { name, address: "https://tom.example.com/" }),
  ).rejects.toMatchObject({ code: "not_allowed" });
  expect(await tom.call("receivers.list", {})).toMatchObject([{ address: null, hasAddress: true }]);
  const { items } = await olga.call("activity.list", { search: null, cursor: null });
  expect(items).toContainEqual(expect.objectContaining({ says: "Changed where crm is" }));
  expect(JSON.stringify(items)).not.toContain("key=secret");
});
