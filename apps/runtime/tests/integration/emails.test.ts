import { exports } from "cloudflare:workers";
import { expect, it } from "vitest";

import { openAsOwner, openSite, readEmails, settle, siteOf } from "../support/studio.ts";

const languages = ["en", "fr", "hi", "mfe", "ar"] as const;
const name = "The Harbour Choir & Orchestra of Port Louis and Grand Baie";

const open = () =>
  openSite(
    siteOf({
      name,
      languages,
      accounts: { join: "invited", signInWith: ["email"], fields: {} },
      payments: { currencies: { MUR: "mips" } },
      shop: { deliverTo: ["MU"], fields: {} },
      pages: { look: { accent: "#ffd233" } },
    }),
  );

it("says everything in both versions of each email, in every language", async () => {
  await open();
  const { call } = await openAsOwner();
  const emails = await call("email.list", {});
  expect(emails.map(({ id }) => id)).toContain("payments.to_pay");

  const mistakes: string[] = [];
  const openings = new Set<string>();
  for (const { id } of emails) {
    const { values } = await call("email.open", { id });
    const amounts =
      id === "shop.draft"
        ? [/\b30[.,]00\b/u, /\b90[.,]00\b/u, /\b120[.,]00\b/u]
        : values.some((value) => value.name === "amount")
          ? [/1[,.\s\u202f]?800/u]
          : [];
    for (const language of languages) {
      const { subject, html, text } = await call("email.preview", { id, language });
      const direction = language === "ar" ? "rtl" : "ltr";
      const isRight = {
        "no value is missing": !/undefined|\[object|\{\w+\}/u.test(subject + text + html),
        "it runs the right way": html.includes(`<html dir="${direction}" lang="${language}">`),
        "it names the site": html.includes("The Harbour Choir &amp; Orchestra"),
        // A path means nothing in an email.
        "every address is whole": [...html.matchAll(/href="([^"]*)"/gu)].every(([, address = ""]) =>
          /^https:\/\/(?:site|track)\.example/u.test(address),
        ),
        "the plain version has every amount": amounts.every((amount) => amount.test(text)),
        "the HTML version has every amount": amounts.every((amount) => amount.test(html)),
      };
      for (const [rule, holds] of Object.entries(isRight))
        if (!holds) mistakes.push(`${id} in ${language}: ${rule}`);
      // The heading stands above it.
      openings.add(text.split("\n\n")[1] ?? "");
    }
  }
  expect(mistakes).toEqual([]);
  expect(openings.size).toBe(emails.length * languages.length);
});

it("gives each value of an email a name of its own that can stand between braces", async () => {
  await open();
  const { call } = await openAsOwner();
  const emails = await call("email.list", {});
  const mistakes: string[] = [];
  for (const language of ["en", "fr"] as const) {
    await call("staff.choose_language", { language });
    for (const { id } of emails) {
      const { values } = await call("email.open", { id });
      const labels = values.map(({ label }) => label);
      if (new Set(labels).size < labels.length || /[{}]/u.test(labels.join("")))
        mistakes.push(`${id} in ${language}: ${labels.join(", ")}`);
    }
  }
  expect(mistakes).toEqual([]);
});

it("shows whoever builds the site every email, also those to staff", async () => {
  await open();
  const visit = (path: string) =>
    exports
      .default({ props: { door: "site" } })
      .fetch(new Request(`https://site.example/pakshi/emails${path}`));
  const list = await (await visit("?email=staff.invited&language=fr&show=text")).text();
  const [, shown] = /src="\/pakshi\/emails([^"]*)"/u.exec(list) ?? [];
  const invited = await (await visit(shown?.replaceAll("&amp;", "&") ?? "")).text();
  expect(invited).toContain("Choisir un mot de passe\nhttps://studio.example/studio/");
  expect((await visit("/shop.nothing")).status).toBe(404);
});

it("keeps renewal terms off a one-time receipt and uses the selected example for a test", async () => {
  await open();
  const { call } = await openAsOwner();
  const receipt = { id: "payments.paid", language: "en" };
  const { examples } = await call("email.open", { id: receipt.id });
  const renewal = examples.find(({ id }) => id === "renewal");
  expect(renewal).toBeDefined();
  const once = await call("email.preview", receipt);
  expect(once.text).not.toContain("Then we charge");
  expect(once.html).not.toContain("change your card");
  const draft = { ...receipt, example: "renewal", texts: { note: "Bring your songbook." } };
  const recurring = await call("email.preview", draft);
  expect(recurring.text).toContain("Then we charge");
  expect(recurring.html).toContain("Bring your songbook.");
  await call("email.send_to_myself", draft);
  await settle();
  expect(await readEmails()).toContainEqual(expect.objectContaining({ text: recurring.text }));
  expect((await call("email.preview", receipt)).text).toBe(once.text);
});

it("offers fictional orders only when no real order can be shown", async () => {
  await open();
  const { call } = await openAsOwner();
  const id = "shop.sent";
  const { examples } = await call("email.open", { id });
  expect(examples.map(({ id }) => id)).toEqual(["sample"]);
  await expect(
    call("email.preview", { id, language: "en", example: "latest" }),
  ).rejects.toMatchObject({ code: "not_found" });
});
