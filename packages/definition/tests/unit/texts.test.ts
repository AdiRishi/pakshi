import { expect, it } from "vitest";

import type { SiteDefinition } from "../../src/index.ts";
import {
  checkTexts,
  chooseLanguage,
  readerOf,
  staffTexts,
  textsOfVisitors,
  untranslatedTexts,
  visitorTexts,
  write,
} from "../../src/texts.ts";

const en = {
  tries: { one: "One try left.", other: "{count} tries left." },
  pay: "Pay {amount}",
  thanks: "Thank you, {name}",
} as const;
const texts = visitorTexts("bakery", {
  en,
  fr: { tries: "Encore {count}.", pay: "Payer {amount}", thanks: "Merci, {name}" },
  hi: { tries: "{count} बाकी।", pay: "{amount} चुकाएँ", thanks: "धन्यवाद, {name}" },
  mfe: { tries: "Reste {count}.", pay: "Pey {amount}", thanks: "Mersi, {name}" },
  ar: {
    tries: {
      zero: "لم تبق محاولات.",
      one: "بقيت محاولة واحدة.",
      two: "بقيت محاولتان.",
      few: "بقيت {count} محاولات.",
      many: "بقيت {count} محاولةً.",
      other: "بقيت {count} محاولة.",
    },
    pay: "ادفع {amount}",
    thanks: "شكرًا لك يا {name}",
  },
});

const staff = staffTexts("bakery.staff", {
  en: { pay: "Collect {amount} from {name}" },
  fr: { pay: "Demander à {name} de payer {amount}" },
});

it("keeps bilingual staff instructions out of the visitor catalogue", () => {
  const order = staff.said("pay", { amount: "4 €", name: "Asha" });
  expect(write(order, readerOf("en", {}))).toBe("Collect 4 € from Asha");
  expect(write(order, readerOf("fr", {}))).toBe("Demander à Asha de payer 4 €");
  const visitors = textsOfVisitors();
  expect(visitors["bakery.pay"]).toBe("Pay {amount}");
  expect(visitors).not.toHaveProperty(["bakery.staff.pay"]);
});

it("selects all six Arabic plural forms and isolates the digits", () => {
  const say = texts.in(readerOf("ar", {}));
  expect([0, 1, 2, 3, 11, 100].map((count) => say("tries", { count }))).toEqual([
    "لم تبق محاولات.",
    "بقيت محاولة واحدة.",
    "بقيت محاولتان.",
    "بقيت \u20683\u2069 محاولات.",
    "بقيت \u206811\u2069 محاولةً.",
    "بقيت \u2068100\u2069 محاولة.",
  ]);
});

it("uses site overrides before default translations and falls back per message", () => {
  const site = {
    texts: {
      fr: { "bakery.thanks": "Bon appétit, {name}" },
      de: { "bakery.pay": "{amount} bezahlen" },
    },
  };
  const amount = { minorUnits: 420, currency: "EUR" };
  const french = texts.in(readerOf("fr", site));
  expect(french("thanks", { name: "Asha" })).toBe("Bon appétit, Asha");
  expect(french("pay", { amount })).toBe("Payer 4,20\u00a0€");
  const german = texts.in(readerOf("de-AT", site));
  expect(german("pay", { amount })).toMatch(/^(?:4,20\s€|€\s?4,20) bezahlen$/u);
  expect(german("thanks", { name: "Asha" })).toBe("Thank you, Asha");
});

it.each<[string, SiteDefinition["languages"], string]>([
  ["fr-CA", ["en-MU", "fr"], "fr"],
  ["en;q=0.5,fr", ["en-GB", "fr"], "fr"],
  ["en-US", ["fr"], "fr"],
  ["de", ["fr", "en"], "fr"],
  ["ar", ["en", "de"], "en"],
  ["de", ["pt"], "pt"],
  ["nl-BE", ["en", "nl"], "nl"],
])("matches browser preference %s against %j and selects %s", (browser, languages, tag) => {
  const texts = { nl: { "bakery.pay": "Betaal {amount}" } };
  expect(chooseLanguage(browser, { languages, texts }).tag).toBe(tag);
});

it("renders the same saved messages in each reader's language", () => {
  const said = [texts.said("thanks", { name: "Asha" }), texts.said("tries", { count: 1 })];
  const saved = JSON.parse(JSON.stringify(said));
  expect(write(saved, readerOf("en-GB", {}))).toBe("Thank you, Asha One try left.");
  expect(write(saved, readerOf("mfe", {}))).toBe("Mersi, Asha Reste 1.");
});

const english = {
  "bakery.pay": en.pay,
  "bakery.tries": en.tries,
  "bakery.thanks": en.thanks,
  "bakery.order": "{name} ordered {count} loaves",
} as const;

it("lists only missing German messages for an Austrian and Mauritian site", () => {
  const texts = { de: { "bakery.pay": "{amount} bezahlen" } };
  const missing = untranslatedTexts({ languages: ["de-AT", "fr-MU"], texts }, english);
  expect(missing).toHaveLength(1);
  expect(missing[0]).toContain("src/texts/de.json");
  expect(missing[0]).toContain("bakery.tries");
  expect(missing[0]).toContain("bakery.thanks");
  expect(missing[0]).toContain("bakery.order");
  expect(missing[0]).not.toContain("bakery.pay");
});

it("requires payment and invoice translations only when payments are enabled", () => {
  const words = {
    "shop.back": "Back",
    "accounts.signIn": "Sign in",
    "payments.pay": "Pay now",
    "invoices.number": "Invoice number",
    "email.notNow": "Try again",
    "browser.broke": "Check the connection",
  };
  const site = {
    languages: ["it"],
    texts: { it: { "browser.broke": "Controlla la connessione" } },
  } as const;
  expect(untranslatedTexts(site, words)).toEqual([]);
  const payments = { currencies: { EUR: "stripe" } } as const;
  const missing = untranslatedTexts({ ...site, payments }, words);
  expect(missing).toHaveLength(1);
  expect(missing[0]).toContain("payments.pay");
  expect(missing[0]).toContain("invoices.number");
  expect(missing[0]).not.toMatch(/shop\.back|accounts\.signIn|email\.notNow|browser\.broke/u);
});

it("allows a singular form to spell out the count while keeping the buyer's name", () => {
  const order = { one: "{name} a commandé un pain", other: "{name} a commandé {count} pains" };
  const texts = { fr: { "bakery.order": order } };
  expect(checkTexts({ languages: ["fr-MU"], texts }, english)).toEqual([]);
});

it("reports missing values across messages and language files in one check", () => {
  const texts = {
    en: { "bakery.pay": "Pay", "bakery.thanks": "Thanks" },
    fr: { "bakery.tries": "Réessayez" },
  };
  const errors = checkTexts({ languages: ["en", "fr"], texts }, english);
  expect(errors).toEqual(
    expect.arrayContaining([
      expect.stringMatching(/en\.json.*bakery\.pay.*\{amount\}/u),
      expect.stringMatching(/en\.json.*bakery\.thanks.*\{name\}/u),
      expect.stringMatching(/fr\.json.*bakery\.tries.*\{count\}/u),
    ]),
  );
});

it.each([
  ["an unknown message", "hi", '{"bakery.pays":"चुकाएँ"}', /"bakery\.pays"/u],
  ["the wrong module", "hi", '{"shop.pay":"चुकाएँ"}', /"shop\.pay".*"bakery\.pay"/u],
  ["an unknown value", "hi", '{"bakery.pay":"{sum} चुकाएँ"}', /bakery\.pay.*\{sum\}.*\{amount\}/u],
  [
    "plurals without a count",
    "hi",
    '{"bakery.thanks":{"other":"धन्यवाद, {name}"}}',
    /bakery\.thanks.*count/u,
  ],
  ["a blank message", "en", '{"bakery.thanks":" "}', /bakery\.thanks.*empty/u],
  [
    "a missing count in the fallback",
    "en",
    '{"bakery.tries":{"one":"One left","other":"A few left"}}',
    /bakery\.tries.*other.*\{count\}/u,
  ],
  [
    "a missing name in the singular",
    "fr",
    '{"bakery.order":{"one":"Un pain","other":"{name} a commandé {count} pains"}}',
    /bakery\.order.*one.*\{name\}/u,
  ],
  ["an array of messages", "fr", '["Payer"]', /object/u],
  ["a numeric message", "ar", '{"bakery.pay":5}', /bakery\.pay.*sentence/u],
  ["a missing fallback", "ar", '{"bakery.tries":{"one":"محاولة"}}', /bakery\.tries.*other/u],
  ["an unsupported site language", "de", '{"bakery.thanks":"Danke, {name}"}', /languages/u],
] as const)("reports %s in the %s file", (_, language, file, problem) => {
  const texts = { [language]: JSON.parse(file) };
  const errors = checkTexts({ languages: ["en", "hi", "fr", "ar"], texts }, english);
  expect(errors).toHaveLength(1);
  expect(errors[0]).toContain(`src/texts/${language}.json`);
  expect(errors[0]).toMatch(problem);
});
