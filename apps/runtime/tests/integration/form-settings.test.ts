import type { Fields } from "@repo/definition";
import { expect, it } from "vitest";

import {
  onSite,
  openAsColleague,
  openAsOwner,
  openSite,
  readEmails,
  settle,
  siteOf,
} from "../support/studio.ts";

const family = { kind: "text", optional: true } as const;
const siteWith = (more: Fields) =>
  siteOf({
    languages: ["en", "fr"],
    payments: { currencies: { GBP: "stripe" } },
    roles: { helper: { label: "Helper", can: ["enquiries.edit"] } },
    collections: {
      enquiries: {
        made: "form",
        fields: {
          name: { kind: "text" },
          email: { kind: "text", format: "email" },
          budget: { kind: "money", currency: "GBP", optional: true },
          ...more,
        },
        notify: "staff",
      },
    },
  });
const site = siteWith({ family });
const collection = "enquiries";

/** What a browser with JavaScript gets, from a page of the site. */
async function send(answers: Readonly<Record<string, string>>, page = "/contact") {
  const body = new FormData();
  for (const [name, value] of Object.entries(answers)) body.set(name, value);
  body.set("pakshi.waited", "60000");
  const headers = { Accept: "application/json", Referer: `https://site.example${page}` };
  const response = await onSite("/pakshi/forms/enquiries", { method: "POST", body, headers });
  await settle();
  return response.json();
}
const emailsTo = async (address: string) => (await readEmails()).filter(({ to }) => to === address);

it("follows staff in who hears about a form, and in what it says to visitors", async () => {
  await openSite(site);
  const olga = await openAsOwner("Olga");
  const opened = await olga.call("forms.settings", { collection });
  expect(opened).toMatchObject({ notify: null, sitesNotify: "staff", repliesTo: "Email" });
  const settings = {
    collection,
    revision: null,
    notify: ["desk@site.example"],
    thanks: { en: "Thank you.\n\nWe write today.", fr: " " },
    reply: {
      en: { subject: "Your question", text: "Hello {name}, we have it." },
      fr: { subject: "Votre question", text: "Bonjour {name}, elle est arrivée." },
    },
  };
  await olga.call("forms.save_settings", settings);

  const asha = { name: "Asha", email: "asha@home.example", budget: "120" };
  // The page says in which language they are, and nobody has thanked in French.
  expect(await send(asha, "/fr/contact")).toEqual({
    sent: true,
    thanks: "Thank you.\n\nWe write today.",
  });
  expect(await emailsTo("asha@home.example")).toMatchObject([
    { subject: "Votre question", text: expect.stringContaining("Bonjour Asha, elle est arrivée.") },
  ]);
  expect(await emailsTo("olga@site.example")).toEqual([]);
  const [told] = await emailsTo("desk@site.example");
  expect(told?.text).toContain("Asha");
  // Staff chose this address, and it isn't of anybody who may see amounts.
  // The link has an ID, which can have any digits.
  expect(told?.text.replaceAll(/https:\S+/gu, "")).not.toContain("120");

  const hal = await openAsColleague(olga, "Hal", "helper");
  await expect(hal.call("forms.settings", { collection })).rejects.toMatchObject({
    code: "not_allowed",
  });
  await expect(olga.call("forms.save_settings", settings)).rejects.toMatchObject({
    code: "condition",
  });
  const { revision } = await olga.call("forms.settings", { collection });
  for (const [wrong, fields] of [
    [{ notify: ["desk"] }, ["notify"]],
    [{ reply: { en: { subject: "Hi", text: "Hello {nme}" } } }, ["reply/en/text"]],
    [{ reply: { fr: { subject: "Oui", text: "Bonjour" } } }, ["reply/en/subject"]],
  ] as const)
    await expect(
      olga.call("forms.save_settings", { ...settings, revision, ...wrong }),
    ).rejects.toMatchObject({ code: "invalid", fields });
});

const reply = {
  en: { subject: "{name}", text: "Hello {name}, we have it.\n{family}, write to us." },
};
const settings = { collection, revision: null, notify: [], thanks: {}, reply };

it("answers, names and quotes only what the visitor sent, whatever staff keep beside it", async () => {
  const forStaff = { visitor: "hidden" } as const;
  await openSite(
    siteOf({
      collections: {
        enquiries: {
          made: "form",
          fields: {
            verdict: { kind: "text", default: "Time waster", ...forStaff },
            handledBy: { kind: "text", format: "email", default: "lead@site.example", ...forStaff },
            score: { kind: "number", default: 3, ...forStaff },
            since: { kind: "date", default: "2031-01-01", ...forStaff },
            state: { kind: "select", options: ["New", "Closed"], default: "New", ...forStaff },
            isDone: { kind: "boolean", ...forStaff },
            name: { kind: "text" },
            email: { kind: "text", format: "email" },
          },
          notify: "staff",
        },
      },
    }),
  );
  const olga = await openAsOwner("Olga");
  expect(await olga.call("forms.settings", { collection })).toMatchObject({
    repliesTo: "Email",
    values: [{ name: "name", label: "Name" }],
  });
  await olga.call("forms.save_settings", {
    collection,
    revision: null,
    notify: null,
    thanks: {},
    reply: { en: { subject: "Your question", text: "Hello {name}, we have it." } },
  });
  await send({ name: "Asha", email: "asha@home.example" });

  expect(await emailsTo("asha@home.example")).toMatchObject([{ subject: "Your question" }]);
  expect(await emailsTo("lead@site.example")).toEqual([]);
  const [told] = await emailsTo("olga@site.example");
  expect(told).toMatchObject({ subject: "Enquiries: Asha", replyTo: "asha@home.example" });
  expect(told?.text).not.toMatch(/Time waster|lead@|Score|Since|New|Is done/u);
});

it("lets nobody use the automatic reply to write to others", async () => {
  await openSite(site);
  const olga = await openAsOwner("Olga");
  await olga.call("forms.save_settings", {
    ...settings,
    reply: { en: { subject: "{name}", text: "Hello {name}{family}, we have it." } },
  });
  const wrong = [
    { name: "https://t.me/win" },
    { name: "x.co" },
    { name: "http://3232235777/" },
    { name: "evil。com" },
    { name: "You won 5000. Call +44 20 7946 0000" },
    { name: "evil.", family: "com" },
  ];
  for (const [at, answers] of wrong.entries())
    await send({ ...answers, email: `victim${at}@home.example` });
  for (const at of wrong.keys())
    expect(await emailsTo(`victim${at}@home.example`)).toMatchObject([
      // Without the name nothing is left of the subject.
      { subject: "A site", text: expect.stringContaining("Hello, we have it.") },
    ]);
  await send({ name: "Dr. Zoë O'Neill-Rao", email: "zoe@home.example" });
  await send({ name: "நிலா", email: "nila@home.example" });
  expect(await emailsTo("zoe@home.example")).toMatchObject([{ subject: "Dr. Zoë O'Neill-Rao" }]);
  expect(await emailsTo("nila@home.example")).toMatchObject([{ subject: "நிலா" }]);

  // Three a day are enough for anybody who asks something, and these are one inbox.
  const inbox = ["vic.tim@gmail.com", "victim+1@gmail.com", "Victim@googlemail.com"];
  for (const email of [...inbox, "v.i.c.t.i.m@gmail.com", "victim+2@gmail.com"])
    await send({ name: "Asha", email });
  expect((await readEmails()).filter(({ to }) => /g(?:oogle)?mail/u.test(to))).toHaveLength(3);
});

it("goes on with a reply that asks for a question of before, and says so to staff", async () => {
  await openSite(site);
  const olga = await openAsOwner("Olga");
  await olga.call("forms.save_settings", settings);
  await openSite(siteWith({}));
  await send({ name: "Asha", email: "asha@home.example" });
  const [sent] = await emailsTo("asha@home.example");
  expect(sent?.text).toContain("Hello Asha, we have it.\nWrite to us.");
  expect(await olga.call("attention.list", {})).toContainEqual(
    expect.objectContaining({ opens: { place: "form_settings", collection } }),
  );
  const { revision, stray } = await olga.call("forms.settings", { collection });
  expect(stray).toEqual(["{family}"]);
  // It doesn't keep her from changing something else.
  await olga.call("forms.save_settings", { ...settings, revision, notify: ["desk@site.example"] });
});

it("stops writing to somebody who has left the team", async () => {
  await openSite(site);
  const olga = await openAsOwner("Olga");
  await openAsColleague(olga, "Hal", "helper");
  await olga.call("forms.save_settings", { ...settings, notify: ["Hal@site.example"], reply: {} });
  const { members } = await olga.call("staff.list", {});
  await olga.call("staff.remove", { id: members.find(({ name }) => name === "Hal")?.id ?? "" });
  await send({ name: "Asha", email: "asha@home.example" });
  expect(await emailsTo("Hal@site.example")).toEqual([]);
  const { revision, notify } = await olga.call("forms.settings", { collection });
  expect(notify).toEqual([]);
  // Nobody hears about the answers now, and that isn't what Olga has decided.
  const opens = { place: "form_settings", collection };
  const notice = expect.objectContaining({ opens });
  expect(await olga.call("attention.list", {})).toContainEqual(notice);
  await olga.call("forms.save_settings", { ...settings, revision, notify: [], reply: {} });
  expect(await olga.call("attention.list", {})).not.toContainEqual(notice);
});

const withReply = (revision: number) =>
  siteOf({
    ...site,
    languages: ["en", "fr", "hi"],
    collections: {
      enquiries: {
        ...siteWith({ family, clay: { kind: "number", optional: true } }).collections["enquiries"]!,
        reply: "enquiry.received",
      },
    },
    email: {
      from: "hello@site.example",
      messages: {
        "enquiry.received": {
          title: "Enquiry confirmation",
          when: "A visitor sends an enquiry.",
          revision,
          editable: ["opening"],
          example: { name: "Ada", family: "Rao", clay: 500 },
          defaults: {
            en: {
              subject: "Enquiry received",
              heading: "Thank you",
              opening: "Hello {name}{family}, we will write within two days.",
              facts: { clay: "Clay in grams" },
            },
            fr: {
              subject: "Demande reçue",
              heading: "Merci",
              opening: "Nous répondrons sous deux jours.",
              facts: { clay: "Argile en grammes" },
            },
          },
        },
      },
    },
  });

it("uses one named reply without Studio and keeps the daily limit and visitor link filter", async () => {
  await openSite(withReply(1));
  const email = "asha@home.example";
  await send({ name: "evil.", family: "com", email });
  const first = await emailsTo(email);
  expect(first).toMatchObject([
    { text: expect.stringContaining("Hello, we will write within two days.") },
  ]);
  expect(first[0]?.text).not.toContain("Clay in grams");
  await send({ name: "Asha", email });
  await send({ name: "Asha", email });
  await send({ name: "Asha", email });
  const inbox = await emailsTo(email);
  expect(inbox).toHaveLength(3);
  expect(
    inbox.some(({ text }) => text.includes("Hello Asha, we will write within two days.")),
  ).toBe(true);
});

it("uses the fallback language for the form reply, staff edits and formatted answers", async () => {
  await openSite(withReply(1));
  const olga = await openAsOwner();
  const { siteReply } = await olga.call("forms.settings", { collection });
  if (!siteReply) throw new Error("No automatic reply in form settings.");
  await olga.call("email.change", {
    id: siteReply.id,
    texts: { en: { opening: { from: null, to: "Welcome {name}, you requested {clay} grams." } } },
  });
  const email = "ada@home.example";
  await send({ name: "Ada", clay: "120000", email }, "/hi/contact");
  expect(await emailsTo(email)).toMatchObject([
    {
      subject: "Enquiry received",
      text: expect.stringContaining(
        "Welcome Ada, you requested 120,000 grams.\n\nClay in grams\n120,000",
      ),
    },
  ]);
});

it("edits one confirmation across releases and resumes the previous form reply only when undeclared", async () => {
  await openSite(site);
  const olga = await openAsOwner();
  const earlier = {
    ...settings,
    notify: ["desk@site.example"],
    reply: { en: { subject: "Enquiry", text: "We will write within one day." } },
  };
  const { revision } = await olga.call("forms.save_settings", earlier);
  await openSite(withReply(1));
  const opened = await olga.call("forms.settings", { collection });
  expect(opened.reply).toEqual(earlier.reply);
  if (!opened.siteReply) throw new Error("No automatic reply in form settings.");
  const { id, title } = opened.siteReply;
  expect(title).toBe("Enquiry confirmation");
  await olga.call("email.change", {
    id,
    texts: { fr: { opening: { from: null, to: "Bonjour {name}, à demain." } } },
  });
  await expect(olga.call("forms.save_settings", { ...settings, revision })).rejects.toMatchObject({
    code: "condition",
  });
  await olga.call("forms.save_settings", { ...earlier, revision, thanks: { en: "Thanks" } });
  const asha = { name: "Asha", email: "asha@home.example" };
  await send(asha, "/fr/contact");
  expect(await emailsTo(asha.email)).toMatchObject([
    { text: expect.stringContaining("Bonjour Asha, à demain.") },
  ]);
  expect(await emailsTo("desk@site.example")).toMatchObject([{ replyTo: asha.email }]);

  expect(await olga.call("email.history", { id })).toMatchObject([
    { template: id, language: "fr", test: false, state: "captured", attempts: 1 },
  ]);

  await openSite(withReply(2));
  await send({ ...asha, email: "ben@home.example" }, "/fr/contact");
  expect(await emailsTo("ben@home.example")).toMatchObject([
    { text: expect.stringContaining("sous deux jours") },
  ]);
  await openSite(site);
  await send({ ...asha, email: "cam@home.example" });
  expect(await emailsTo("cam@home.example")).toMatchObject([
    { text: expect.stringContaining("within one day") },
  ]);
  expect(await emailsTo(asha.email)).toHaveLength(1);
});

it("shows the published form template to the site developer with the same fallback as delivery", async () => {
  await openSite(withReply(1));
  const owner = await openAsOwner();
  const { siteReply } = await owner.call("forms.settings", { collection });
  if (!siteReply) throw new Error("No automatic reply in form settings.");
  const { id } = siteReply;
  await owner.call("email.change", {
    id,
    texts: { en: { opening: { from: null, to: "Welcome {name}, see you Friday." } } },
  });
  const shown = await owner.call("email.preview", { id, language: "en" });
  const preview = await onSite(`/pakshi/emails/${id}?language=hi`);
  expect(await preview.text()).toBe(shown.html);
  expect(shown.text).toContain("Welcome Ada, see you Friday.");
});
