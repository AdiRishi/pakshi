import { describe, expect, it } from "vitest";

import type { SiteDefinition } from "../../src/index.ts";
import {
  checkTexts,
  chooseLanguage,
  readerOf,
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
      many: "بقيت {count} محاولة.",
      other: "بقيت {count} محاولة.",
    },
    pay: "ادفع {amount}",
    thanks: "شكرًا لك يا {name}",
  },
});
const english = Object.fromEntries(
  Object.entries(en).map(([key, text]) => [`bakery.${key}`, text]),
);

describe("texts", () => {
  it("counts in Arabic with a form for none, one, two, a few and many", () => {
    const say = texts.in(readerOf("ar", {}));
    expect([0, 1, 2, 3, 11, 100].map((count) => say("tries", { count }))).toEqual([
      "لم تبق محاولات.",
      "بقيت محاولة واحدة.",
      "بقيت محاولتان.",
      "بقيت \u20683\u2069 محاولات.",
      "بقيت \u206811\u2069 محاولة.",
      "بقيت \u2068100\u2069 محاولة.",
    ]);
  });

  it("takes a site's own sentences, and a whole language that Pakshi doesn't have", () => {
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
    expect(german("pay", { amount })).toMatch(/4,20.* bezahlen|€.*4,20 bezahlen/u);
    expect(german("thanks", { name: "Asha" })).toBe("Thank you, Asha");
  });

  it.each<[string, SiteDefinition["languages"], string]>([
    ["fr-CA,fr;q=0.9,en;q=0.8", ["en-MU", "fr"], "fr"],
    ["en;q=0.5,fr", ["en-GB", "fr"], "fr"],
    ["en-US", ["fr"], "fr"],
    ["de", ["fr", "en"], "fr"],
    ["fr", ["hi"], "hi"],
    ["ar", ["en", "de"], "en"],
    ["de", ["pt"], "pt"],
    ["nl-BE", ["en", "nl"], "nl"],
  ])("for a browser that asks for %s on a site in %j, writes %s", (browser, languages, tag) => {
    const texts = { nl: { "bakery.pay": "Betaal {amount}" } };
    expect(chooseLanguage(browser, { languages, texts }).tag).toBe(tag);
  });

  it("writes something that was saved for whoever reads it later", () => {
    const said = [texts.said("thanks", { name: "Asha" }), texts.said("tries", { count: 1 })];
    const saved = JSON.parse(JSON.stringify(said));
    expect(write(saved, readerOf("en-GB", {}))).toBe("Thank you, Asha One try left.");
    expect(write(saved, readerOf("mfe", {}))).toBe("Mersi, Asha Reste 1.");
  });

  it("says what a site has to write for a language that Pakshi doesn't have", () => {
    const texts = { de: { "bakery.pay": "{amount} bezahlen" } };
    expect(untranslatedTexts({ languages: ["de-AT", "fr-MU"], texts }, english)).toEqual([
      'Pakshi has no texts in "de", so visitors read some in English. Write bakery.tries, bakery.thanks into src/texts/de.json. All of them are in node_modules/@pakshi/cli/texts.json.',
    ]);
  });

  it("asks only for the texts of the features the site uses", () => {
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
    expect(
      untranslatedTexts({ ...site, payments: { currencies: { EUR: "stripe" } } }, words),
    ).toEqual([expect.stringContaining("Write payments.pay, invoices.number into")]);
  });

  it("names each mistake in a site's file", () => {
    // As a file can be, whatever the types say.
    const texts = JSON.parse(`{
      "hi": {
        "bakery.pays": "चुकाएँ",
        "shop.pay": "चुकाएँ",
        "bakery.pay": "{sum} चुकाएँ",
        "bakery.thanks": { "other": "धन्यवाद" }
      },
      "en": {
        "bakery.pay": "Pay now",
        "bakery.thanks": " ",
        "bakery.tries": { "one": "The last one!", "other": "A few left." }
      },
      "fr": ["Payer"],
      "ar": { "bakery.pay": 5, "bakery.tries": { "one": "محاولة" } },
      "de": { "bakery.thanks": "Danke, {name}" }
    }`);
    const languages = ["en", "hi", "fr", "ar"] as const;
    expect(checkTexts({ languages, texts }, english)).toEqual([
      'src/texts/hi.json: "bakery.pays" isn\'t a text of Pakshi. All of them are in node_modules/@pakshi/cli/texts.json.',
      'src/texts/hi.json: "shop.pay" isn\'t a text of Pakshi. Did you mean "bakery.pay"? All of them are in node_modules/@pakshi/cli/texts.json.',
      'src/texts/hi.json: "bakery.pay" has {sum}, which nothing fills in. It has {amount}.',
      'src/texts/hi.json: "bakery.thanks" counts nothing. Write one sentence.',
      'src/texts/en.json: "bakery.pay" leaves out {amount}.',
      'src/texts/en.json: "bakery.thanks" is empty. Without this line, Pakshi says it itself.',
      'src/texts/en.json: "bakery.tries", other, leaves out {count}.',
      'src/texts/fr.json must be an object, such as { "accounts.signIn": "Come in" }.',
      'src/texts/ar.json: "bakery.pay" isn\'t a sentence.',
      'src/texts/ar.json: "bakery.tries" needs a sentence for each form, and one for "other".',
      'src/texts/de.json is for a language that the site doesn\'t have. Add "de" to languages in src/site.ts, or remove the file.',
    ]);
  });
});
