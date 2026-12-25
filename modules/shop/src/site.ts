import { shopCurrency } from "@repo/definition";
import { chooseLanguage } from "@repo/pages";
import { Call, Refusal } from "@repo/runtime";
import * as Effect from "effect/Effect";

/** What the site says about its shop, in the release that asks. */
export const shopOfSite = Effect.gen(function* () {
  const { definition } = (yield* Call).release;
  const currency = shopCurrency(definition.payments);
  if (definition.shop && currency !== undefined)
    return { ...definition.shop, currency, tax: definition.payments?.tax ?? null };
  return yield* new Refusal({
    code: "invalid",
    message: "This site has no shop.",
    fix: 'Add shop: { deliverTo: ["GB"] } to defineSite in src/site.ts.',
  });
});

/** The language in the address of a page, as in "/fr/cart", or else the first one of the site. */
export const languageOfPage = Effect.fnUntraced(function* (page: string) {
  const { languages } = (yield* Call).release.definition;
  const first = page.split(/[/?#]/u)[1] ?? "";
  return (
    languages.find((language) => language.toLowerCase() === first.toLowerCase()) ?? languages[0]
  );
});

/** The same for somebody who reads it: how amounts look, and which texts of Pakshi they get. */
export const writingIn = Effect.fnUntraced(function* (language: string) {
  return chooseLanguage(language, [language, ...(yield* Call).release.definition.languages]);
});
