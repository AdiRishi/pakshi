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
const send = (body: { readonly [name: string]: string }) =>
  askAsSite("webhooks.send", { webhook: name, body, once: null }, null);
const tries = async () =>
  (await handlersSeen()).filter((handler) => handler === "provider:webhooks.crm").length;

async function openSchool() {
  await openSite(
    siteOf({
      timeZone: "UTC",
      roles: { desk: { label: "Front desk", can: ["people.read"] } },
      accounts: { join: "anyone", signInWith: ["email"], fields: {} },
      secrets: ["CRM_KEY"],
      webhooks: { [name]: { events: ["account.created"] } },
    }),
  );
  return openAsOwner("Olga");
}

it("tries a service that is down for three days, tells staff once, and sends again when they say so", async () => {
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
  expect(told).toMatchObject([{ to: "olga@site.example" }]);
  expect(told[0]?.text).toContain("didn't arrive. The last answer was 500.");

  await olga.call("receivers.set_address", { name, address: at(200) });
  await olga.call("receivers.send_again", { name });
  await settle();
  expect(await read()).toMatchObject({ waiting: 0, failed: 0 });
  expect(await olga.call("attention.list", {})).not.toContainEqual(
    expect.objectContaining(problem),
  );
  // Only what happened stays, and not what was in it.
  expect(await rows("SELECT data, state FROM pakshi_outgoing")).toEqual([
    { data: null, state: "taken" },
    { data: null, state: "taken" },
  ]);
});

it("stops at once for a service that wants no more, until somebody writes its address again", async () => {
  const olga = await openSchool();
  await olga.call("receivers.set_address", { name, address: at(410) });
  await send({ hello: "Asha" });
  await settle();
  const before = await tries();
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
  await olga.call("receivers.set_address", { name, address: at(500) });
  const person = { email: "asha@home.example", name: "Asha" };
  const added = await askAsSite("accounts.add", { person, invite: null }, null);
  const { ok } = await added.json<{ ok: { id: string } }>();
  await settle();
  await olga.call("accounts.delete", { id: ok.id });
  expect(JSON.stringify(await rows("SELECT * FROM pakshi_outgoing"))).not.toContain("asha@");
  expect(await olga.call("receivers.messages", { name, cursor: null })).toMatchObject({
    items: [{ event: "account.created", state: "failed", canSendAgain: false }],
  });
});

it("takes only the public address of another service, and only from whoever may change settings", async () => {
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
  const { items } = await olga.call("activity.list", { search: null, cursor: null });
  expect(items).toContainEqual(expect.objectContaining({ says: "Changed where crm is" }));
  expect(JSON.stringify(items)).not.toContain("key=secret");
});
