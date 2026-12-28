import { env } from "cloudflare:workers";
import { expect, it } from "vitest";

import { rows } from "../support/database.ts";
import {
  advanceTo,
  askAsSite,
  handlersSeen,
  openAsColleague,
  openAsOwner,
  openSite,
  readEmails,
  settle,
  siteOf,
} from "../support/studio.ts";

const hour = 3_600_000;
const day = 24 * hour;
const name = "crm";
const at = (status: number) => `https://crm.example.com/hooks?key=secret&status=${status}`;
const send = (body: { readonly [name: string]: string }, once: string | null = null) =>
  askAsSite("webhooks.send", { webhook: name, body, once }, null);
const tries = async () =>
  (await handlersSeen()).filter((handler) => handler === "provider:webhooks.crm").length;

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

it("tries a service that is down for three days, tells staff, and sends again when they say so", async () => {
  const olga = await openSchool();
  const read = async () => (await olga.call("receivers.list", {}))[0];
  await olga.call("receivers.set_address", { name, address: at(500) });
  const before = await tries();
  const start = Date.now();
  await send({ hello: "Asha" });
  await send({ hello: "Ravi" });
  await advanceTo(start + 2.5 * day);
  expect(await read()).toMatchObject({ waiting: 2, failed: 0 });
  await advanceTo(start + 4 * day);
  expect(await read()).toMatchObject({ waiting: 0, failed: 2 });
  expect((await tries()) - before).toBe(20);

  const problem = { section: "problem", title: "crm doesn't take what the site sends" };
  expect(await olga.call("attention.list", {})).toContainEqual(expect.objectContaining(problem));
  const told = (await readEmails()).filter(({ text }) => text.includes(problem.title));
  // The two can give up a while apart, and then staff hear of the second one a day later.
  expect(told[0]).toMatchObject({ to: "olga@site.example" });
  expect(told[0]?.text).toContain("didn't arrive. The last answer was 500.");

  // A later one that arrives doesn't make up for those that are lost.
  await olga.call("receivers.set_address", { name, address: at(200) });
  await send({ hello: "Mira" });
  await settle();
  expect(await olga.call("attention.list", {})).toContainEqual(expect.objectContaining(problem));

  await olga.call("receivers.send_again", { name });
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

it("keeps a lost message on Home until somebody says that it's fine, and then forgets it", async () => {
  const olga = await openSchool();
  const problems = async () =>
    (await olga.call("attention.list", {})).filter(({ section }) => section === "problem");
  await olga.call("receivers.set_address", { name, address: at(410) });
  await send({ hello: "Asha" });
  await settle();
  await olga.call("receivers.set_address", { name, address: at(200) });
  // Nobody stays signed in for a hundred days, so the message is that old instead.
  const old = 100 * day;
  await rows(`UPDATE pakshi_outgoing SET made_at = made_at - ${old}, tried_at = tried_at - ${old}`);
  await advanceTo(Date.now() + 2 * day);
  expect(await problems()).toHaveLength(1);
  const [crm] = await olga.call("receivers.list", {});
  expect(crm).toMatchObject({ failed: 1, canSendAgain: 0 });
  await olga.call("receivers.dismiss", { name, until: crm?.lastFailedAt ?? 0 });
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
  expect(await rows("SELECT * FROM pakshi_outgoing")).toEqual([]);
});

it("counts `once` only for a message that it has somewhere to send", async () => {
  const olga = await openSchool();
  await send({ order: "1" }, "order 1");
  await olga.call("receivers.set_address", { name, address: at(200) });
  for (let time = 0; time < 2; time += 1) await send({ order: "1" }, "order 1");
  expect(await rows("SELECT id FROM pakshi_outgoing")).toHaveLength(1);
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
    { address: at(200), isOff: false, failed: 1, canSendAgain: 1 },
  ]);
  const { items } = await owner.call("receivers.messages", { name, cursor: null });
  expect(items).toContainEqual(expect.objectContaining({ state: "taken", status: 200 }));
});

it("stops at once for a service that wants no more, until somebody writes its address again", async () => {
  const olga = await openSchool();
  await olga.call("receivers.set_address", { name, address: at(410) });
  await send({ hello: "Asha" });
  await settle();
  const before = await tries();
  await olga.call("receivers.send_again", { name });
  await send({ hello: "Ravi" });
  await settle();
  expect(await tries()).toBe(before);
  expect(await olga.call("receivers.list", {})).toMatchObject([{ isOff: true, failed: 1 }]);

  await olga.call("receivers.set_address", { name, address: at(200) });
  await send({ hello: "Mira" });
  await settle();
  expect(await tries()).toBe(before + 1);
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
