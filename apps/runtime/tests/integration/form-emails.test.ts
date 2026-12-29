import { assert, expect, it } from "vitest";

import {
  askAsSite,
  listing,
  onSite,
  openAsColleague,
  openAsOwner,
  openSite,
  readEmails,
  settle,
  siteOf,
  withApp,
} from "../support/studio.ts";

const pounds = { kind: "money", currency: "GBP" } as const;
const site = siteOf({
  payments: { currencies: { GBP: "stripe" } },
  roles: {
    helper: { label: "Helper", can: ["enquiries.read", "pledges.read"] },
    guide: { label: "Guide", can: ["people.read"] },
  },
  collections: {
    enquiries: {
      made: "form",
      fields: {
        name: { kind: "text" },
        visit: { kind: "date" },
        firstTime: { kind: "boolean" },
      },
      notify: "staff",
    },
    pledges: {
      made: "form",
      fields: {
        gift: pounds,
        monthly: { ...pounds, optional: true },
        name: { kind: "text" },
        funds: { kind: "list", fields: { fund: { kind: "text" }, part: pounds } },
        extras: { kind: "list", fields: { extra: pounds } },
      },
      notify: ["desk@site.example", "hal@site.example"],
    },
    tips: {
      made: "form",
      fields: {
        message: { kind: "text", private: true },
        contact: { kind: "text", format: "email", private: true },
        town: { kind: "text", optional: true },
      },
      notify: "staff",
    },
  },
});

async function enquire(name: string) {
  const body = new URLSearchParams({
    name,
    visit: "2031-02-14",
    firstTime: "on",
    "pakshi.waited": "60000",
  });
  const sent = await onSite("/pakshi/forms/enquiries", {
    method: "POST",
    body,
    headers: { Accept: "application/json" },
  });
  expect(await sent.json()).toMatchObject({ sent: true });
}

it("emails each authorized reader their own translation and a link to the saved enquiry", async () => {
  await openSite(site);
  const olga = await openAsOwner();
  await openAsColleague(olga, "Edith", "guide");
  const hal = await openAsColleague(olga, "Hal", "helper");
  await hal.call("staff.choose_language", { language: "fr" });
  await enquire("Asha");
  await settle();
  const { items } = await olga.call("records.list", {
    ...listing,
    collection: "enquiries",
    show: "all",
  });
  expect(items).toMatchObject([{ values: { name: "Asha" } }]);
  const page = `https://studio.example/studio/records/enquiries?open=${items[0]?.id}`;
  const told = (await readEmails()).filter(({ text, subject }) =>
    (text + subject).includes("Asha"),
  );
  expect(told.map(({ to }) => to).sort()).toEqual(["hal@site.example", "olga@site.example"]);
  for (const [address, date, yes] of [
    ["hal@site.example", "ven. 14 févr. 2031", "Oui"],
    ["olga@site.example", "Fri, Feb 14, 2031", "Yes"],
  ] as const) {
    const email = told.find(({ to }) => to === address);
    expect(email?.subject).toMatch(/Enquiries.*Asha/u);
    expect(email?.text).toContain(page);
    expect(email?.text).toContain(date);
    expect(email?.text).toContain(yes);
  }
});

it("stops access to an enquiry and its pending email when a reader changes roles", async () => {
  await openSite(site);
  const owner = await openAsOwner();
  const hal = await openAsColleague(owner, "Hal", "helper");
  const { id } = await hal.call("staff.me", {});
  const change = await withApp(owner);
  await enquire("Asha");
  const enquiries = { ...listing, collection: "enquiries", show: "all" } as const;
  const [entry] = (await hal.call("records.list", enquiries)).items;
  assert.isDefined(entry);
  expect(entry.values).toMatchObject({ name: "Asha" });
  await change.call("staff.change_role", { id, role: "guide" });
  await expect(
    hal.call("records.open", { collection: "enquiries", id: entry.id }),
  ).rejects.toMatchObject({ code: "not_allowed" });
  await settle();
  const notices = (await readEmails()).filter(({ text, subject }) =>
    (text + subject).includes("Asha"),
  );
  expect(notices).toMatchObject([{ to: "olga@site.example" }]);
});

it("tells staff about a form, however much a visitor wrote", async () => {
  await openSite(site);
  await openAsOwner();
  const body = new FormData();
  body.set("name", `https://evil.example/ ${"नमस्ते ".repeat(1200)}`);
  body.set("visit", "2031-02-14");
  body.set("pakshi.waited", "60000");
  await onSite("/pakshi/forms/enquiries", { method: "POST", body });
  await settle();
  const told = (await readEmails()).find(({ subject }) => subject.startsWith("Enquiries: https"));
  expect(told).toMatchObject({
    to: "olga@site.example",
    text: expect.stringContaining("Read all of it in Studio."),
  });
  expect(told?.subject.length).toBeLessThanOrEqual(200);
});

it("keeps what is private out of the email, also out of its subject and its reply address", async () => {
  await openSite(site);
  await openAsOwner();
  const body = new FormData();
  body.set("message", "The minister sold the beach");
  body.set("contact", "source@example.com");
  body.set("town", "Souillac");
  body.set("pakshi.waited", "60000");
  await onSite("/pakshi/forms/tips", { method: "POST", body });
  await settle();
  const told = (await readEmails())
    .filter(({ to }) => to === "olga@site.example")
    .find(({ subject }) => subject.startsWith("Tips"));
  expect(told).toMatchObject({
    subject: "Tips: Souillac",
    replyTo: null,
    text: expect.stringContaining("Souillac"),
  });
  expect(told?.text).toContain("only in Studio");
  expect(JSON.stringify(await readEmails())).not.toMatch(/minister|source@/u);
});

it("names an amount without telling it to staff who see none, also inside a list", async () => {
  await openSite(site);
  await openAsColleague(await openAsOwner(), "Hal", "helper");
  const amount = (minor: number) => ({ $money: [minor, "GBP"] });
  const values = {
    gift: amount(12_300),
    name: "Asha",
    funds: [{ id: "a", fund: "Roof", part: amount(4500) }],
    extras: [{ id: "b", extra: amount(6700) }],
  };
  const pledge = { change: "create", collection: "pledges", id: "asha", values };
  await askAsSite("data.write", { changes: [pledge] }, null);
  await settle();
  const told = (await readEmails()).filter(({ subject }) => subject === "Pledges: Asha");
  expect(told.map(({ to }) => to).sort()).toEqual(["desk@site.example", "hal@site.example"]);
  const limited = told.find(({ to }) => to === "hal@site.example");
  expect(limited?.text).toContain("Roof");
  expect(limited?.text).toMatch(/Gift[^]*An amount[^]*Extras[^]*An amount/u);
  expect(JSON.stringify(limited)).not.toMatch(/£|GBP|123[.,]00|45[.,]00|67[.,]00/u);
  const desk = told.find(({ to }) => to === "desk@site.example");
  for (const amount of ["£123.00", "£45.00", "£67.00"]) expect(desk?.text).toContain(amount);
});
