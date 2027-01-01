import { shopCollections } from "@repo/definition";
import { createStaffClient } from "@repo/staff-client";
import { env } from "cloudflare:workers";
import { assert, expect, it } from "vitest";

import { orderSongbook, payForSongbook, stockSongbooks } from "../support/orders.ts";
import { onSite, openAsOwner, openSite, readEmails, settle, siteOf } from "../support/studio.ts";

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

async function readEmail(html: string) {
  const links: string[] = [];
  let language: string | null = null;
  let direction: string | null = null;
  await new HTMLRewriter()
    .on("html", {
      element(root) {
        language = root.getAttribute("lang");
        direction = root.getAttribute("dir");
      },
    })
    .on("a[href]", {
      element(link) {
        links.push(link.getAttribute("href") ?? "");
      },
    })
    .transform(new Response(html))
    .text();
  return { language, direction, links };
}

it("allows read-only draft previews only for roles with settings access", async () => {
  await openSite(
    siteOf({
      roles: {
        desk: { label: "Desk", can: ["settings.edit"] },
        helper: { label: "Helper", can: ["people.edit"] },
      },
    }),
  );
  const { send } = await openAsOwner();
  const desk = createStaffClient({ send, asRole: () => "desk" });
  const helper = createStaffClient({ send, asRole: () => "helper" });
  const draft = { language: "en", subject: "Venue", parts: [{ text: "Meet in Hall B." }] };
  await expect(helper.call("email.preview_draft", draft)).rejects.toMatchObject({
    code: "not_allowed",
  });
  const preview = await desk.call("email.preview_draft", draft);
  expect(preview.text).toContain("Meet in Hall B.");
});

it("says everything in both versions of each email, in every language", async () => {
  await open();
  const { call } = await openAsOwner();
  const emails = await call("email.list", {});
  expect(emails.map(({ id }) => id)).toContain("payments.to_pay");

  const mistakes: string[] = [];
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
      const email = await readEmail(html);
      const isRight = {
        "no value is missing": !/undefined|\[object|\{\w+\}/u.test(subject + text + html),
        "it runs the right way": email.direction === direction && email.language === language,
        "it names the site":
          html.includes("The Harbour Choir &amp; Orchestra") && text.includes(name),
        "it links to the site": email.links.some((url) =>
          /^https:\/\/site\.example\/?$/u.test(url),
        ),
        "every address is whole": email.links.every((url) =>
          /^https:\/\/(?:site|track)\.example(?:\/|$)/u.test(url),
        ),
        "both versions link to the order":
          !id.startsWith("shop.") ||
          id === "shop.draft" ||
          email.links.some(
            (url) => url.startsWith("https://site.example/pakshi/order/") && text.includes(url),
          ),
        "both versions link to payment":
          id !== "shop.draft" ||
          (email.links.includes("https://site.example/pay") &&
            text.includes("https://site.example/pay")),
        "both versions offer tracking":
          id !== "shop.sent" ||
          email.links.some((url) => url.startsWith("https://track.example/") && text.includes(url)),
        "the plain version has every amount": amounts.every((amount) => amount.test(text)),
        "the HTML version has every amount": amounts.every((amount) => amount.test(html)),
      };
      for (const [rule, holds] of Object.entries(isRight))
        if (!holds) mistakes.push(`${id} in ${language}: ${rule}`);
    }
  }
  expect(mistakes).toEqual([]);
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

it("opens the French staff invitation as plain text from the email catalogue", async () => {
  await open();
  const path = "/pakshi/emails";
  const list = await onSite(`${path}?email=staff.invited&language=fr&show=text`);
  const previews: string[] = [];
  await new HTMLRewriter()
    .on("*", {
      element(element) {
        const address = element.getAttribute("src") ?? element.getAttribute("href");
        if (address?.startsWith(`${path}/`)) previews.push(address.replaceAll("&amp;", "&"));
      },
    })
    .transform(list)
    .text();
  const invitation = previews.find((url) => url.startsWith(`${path}/staff.invited?`));
  assert.isDefined(invitation);
  const preview = await onSite(invitation);
  expect(preview.headers.get("Content-Type")).toMatch(/^text\/plain/u);
  const text = await preview.text();
  expect(text).toContain("Mira Lal");
  expect(text).toContain("Choisir un mot de passe");
  expect(text).toContain("https://studio.example/studio/");
  expect((await onSite(`${path}/shop.nothing`)).status).toBe(404);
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

async function openShop() {
  const shop = { deliverTo: ["GB"], fields: {} };
  await openSite(
    siteOf({
      shop,
      collections: shopCollections(shop),
      payments: { currencies: { GBP: "stripe" } },
    }),
  );
  const owner = await openAsOwner();
  await stockSongbooks(owner);
  return owner;
}

it("keeps the order request and receipt without either private buyer link", async () => {
  const owner = await openShop();
  const order = await orderSongbook(owner, "Ines");
  await settle();
  await payForSongbook(order.url);
  const sent = (await readEmails()).filter(({ to }) => to === "ines@home.example");
  expect(sent).toMatchObject([
    { text: expect.stringContaining(order.url) },
    { text: expect.stringContaining("/pakshi/order/") },
  ]);

  const { objects } = await env.FILES.list({ prefix: "email/copies/" });
  const copies = await Promise.all(
    objects.map(async ({ key }) => {
      const stored = await env.FILES.get(key);
      assert.isNotNull(stored);
      const body = stored.body.pipeThrough(new DecompressionStream("gzip"));
      return new Response(body).json<{ subject: string; html: string; text: string }>();
    }),
  );
  expect(copies).toHaveLength(2);
  for (const [index, message] of sent.entries()) {
    const copy = copies.find(({ subject }) => subject === message.subject);
    assert.isDefined(copy);
    for (const version of [copy.html, copy.text]) {
      expect(version).toContain("Choir songbook");
      expect(version).toContain(
        index === 0 ? "Pay £18.00 [link omitted]" : "See your order [link omitted]",
      );
    }
  }
  expect(JSON.stringify(copies)).not.toContain(order.url);
  expect(JSON.stringify(copies)).not.toContain("/pakshi/order/");
});

it("offers the latest order alongside the sample once it is ready to send", async () => {
  const owner = await openShop();
  const { call } = owner;
  const id = "shop.sent";
  const { examples } = await call("email.open", { id });
  expect(examples.map(({ id }) => id)).toEqual(["sample"]);
  await expect(
    call("email.preview", { id, language: "en", example: "latest" }),
  ).rejects.toMatchObject({ code: "not_found" });

  const order = await orderSongbook(owner, "Ines");
  await expect(
    call("email.preview", { id, language: "en", example: "latest" }),
  ).rejects.toMatchObject({ code: "not_found" });
  await payForSongbook(order.url);
  const available = await call("email.open", { id });
  expect(available.examples.map(({ id }) => id)).toEqual(["sample", "latest"]);
  const latest = await call("email.preview", { id, language: "en", example: "latest" });
  expect(latest.isReal).toBe(true);
  expect(latest.text).toContain("Choir songbook");
  expect(latest.html).toContain("Ines");
  const sample = await call("email.preview", { id, language: "en", example: "sample" });
  expect(sample.isReal).toBe(false);
  expect(sample.text).not.toContain("Ines");
});
