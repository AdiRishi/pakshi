import { readerOf, staffTexts, translation, visitorTexts } from "@repo/definition/texts";

const en = {
  pay: "Pay {amount}",
  tries: { one: "One try left.", other: "{count} tries left." },
} as const;

const translate = translation<typeof en>();
const fr = translate({ pay: "Payer {amount}", tries: "Encore {count}." });

// @ts-expect-error Missing tries.
translate({ pay: "Payer {amount}" });
// @ts-expect-error Unknown message key.
translate({ ...fr, thanks: "Merci" });
// @ts-expect-error Extra placeholder even though amount is present.
translate({ ...fr, pay: "Payer {amount} pour {name}" });
// @ts-expect-error Missing amount.
translate({ ...fr, pay: "Payer" });
// @ts-expect-error The fallback plural must include count.
translate({ ...fr, tries: { one: "Encore un.", other: "Encore quelques-uns." } });

staffTexts("bakery.staff", { en, fr });
// @ts-expect-error Staff messages need a separate namespace.
staffTexts("bakery", { en, fr });
// @ts-expect-error Staff also need French.
staffTexts("bakery.staff", { en });

const languages = { en, fr, hi: en, mfe: en };
// @ts-expect-error Visitor messages also need Arabic.
visitorTexts("bakery", languages);

const bakery = visitorTexts("bakery", { ...languages, ar: en });
bakery.said("tries", { count: 2 });
// @ts-expect-error Plural selection requires a number.
bakery.said("tries", { count: "2" });
// @ts-expect-error Missing amount.
bakery.said("pay");
// @ts-expect-error Extra argument.
bakery.said("pay", { amount: "£1", sum: "£1" });

const say = bakery.in(readerOf("fr", {}));
say("pay", { amount: "1 €" });
// @ts-expect-error Unknown message key.
say("pays", { amount: "1 €" });
// @ts-expect-error The reader needs the same amount as a saved message.
say("pay");
