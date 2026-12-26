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

const site = siteOf({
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
      },
      notify: "staff",
    },
  },
});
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
  expect(told?.text).not.toContain("120");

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

it("lets nobody use the automatic reply to write to others", async () => {
  await openSite(site);
  const olga = await openAsOwner("Olga");
  await olga.call("forms.save_settings", {
    collection,
    revision: null,
    notify: [],
    thanks: {},
    reply: { en: { subject: "Hello {name}", text: "Hello {name}, we have it." } },
  });
  for (const name of ["Win at evil.example/now", "Asha", "Asha", "Asha"])
    await send({ name, email: "victim@home.example" });
  const sent = await emailsTo("victim@home.example");
  // Three a day are enough for anybody who asks something.
  expect(sent).toHaveLength(3);
  expect(JSON.stringify(sent)).not.toContain("evil");
});
