/** https://docs.stripe.com/api/checkout/sessions/create#create_checkout_session-locale */
const languages = new Set(
  `ar bg cs da de el en en-GB es es-419 et fi fil fr fr-CA he hr hu id it ja ko lt lv ms mt nb nl pl
  pt pt-BR ro ru sk sl sv th tr vi zh zh-HK zh-TW`.split(/\s+/u),
);

/** The language of Stripe's page. For one that Stripe doesn't have, the browser decides. */
export function languageOf(wanted: string) {
  if (languages.has(wanted)) return wanted;
  const [language = ""] = wanted.split("-");
  return languages.has(language) ? language : "auto";
}
