import { expect, it } from "vitest";

import {
  listing,
  onSite,
  openAsColleague,
  openAsOwner,
  openSite,
  readEmails,
  settle,
  siteOf,
} from "../support/studio.ts";

const site = siteOf({
  roles: {
    helper: { label: "Helper", can: ["enquiries.read"] },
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

it("emails the answers of a form to staff who may read them, each in their own language", async () => {
  await openSite(site);
  const olga = await openAsOwner();
  await openAsColleague(olga, "Edith", "guide");
  const hal = await openAsColleague(olga, "Hal", "helper");
  await hal.call("staff.choose_language", { language: "fr" });
  const body = new FormData();
  body.set("name", "Asha");
  body.set("visit", "2031-02-14");
  body.set("firstTime", "on");
  body.set("pakshi.waited", "60000");
  await onSite("/pakshi/forms/enquiries", { method: "POST", body });
  await settle();
  const { items } = await olga.call("records.list", {
    ...listing,
    collection: "enquiries",
    show: "all",
  });
  const page = `https://studio.example/studio/records/enquiries?open=${items[0]?.id}`;
  const told = (await readEmails()).filter(({ subject }) => subject.includes("Asha"));
  expect(told).toMatchObject([
    {
      to: "hal@site.example",
      subject: "Enquiries : Asha",
      text: expect.stringContaining(
        `Visit\nven. 14 févr. 2031\n\nFirst time\nOui\n\nOuvrir dans Studio\n${page}`,
      ),
    },
    {
      to: "olga@site.example",
      subject: "Enquiries: Asha",
      text: expect.stringContaining(
        `Visit\nFri, Feb 14, 2031\n\nFirst time\nYes\n\nOpen it in Studio\n${page}`,
      ),
    },
  ]);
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
    text: expect.stringMatching(
      /\n\nTown\nSouillac\n\nSome answers are only in Studio\.\n\nOpen it in Studio\n/u,
    ),
  });
  expect(JSON.stringify(told)).not.toMatch(/minister|source@/u);
});
