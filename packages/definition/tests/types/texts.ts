/** Each mistake here must not compile, and `tsc -p tests` fails if one does. */
import { translation, visitorTexts } from "../../src/texts.ts";

const en = {
  pay: "Pay {amount}",
  tries: { one: "One try left.", other: "{count} tries left." },
} as const;

export const right = translation<typeof en>()({ pay: "Payer {amount}", tries: "Encore {count}." });

// @ts-expect-error A text is missing.
export const missing = translation<typeof en>()({ pay: "Payer {amount}" });

export const misspelt = translation<typeof en>()({
  pay: "Payer {amount}",
  tries: "Encore {count}.",
  // @ts-expect-error The English file has no text "thanks".
  thanks: "Merci",
});

export const anotherValue = translation<typeof en>()({
  // @ts-expect-error The English text has no {sum}.
  pay: "Payer {sum}",
  tries: "Encore {count}.",
});

export const leftOut = translation<typeof en>()({
  // @ts-expect-error This leaves out {amount}.
  pay: "Payer",
  tries: "Encore {count}.",
});

export const leftOutOfMany = translation<typeof en>()({
  pay: "Payer {amount}",
  // @ts-expect-error "other" leaves out {count}.
  tries: { one: "Encore un.", other: "Encore quelques-uns." },
});

// @ts-expect-error Visitors read five languages.
visitorTexts("bakery", { en, fr: right });

const { said } = visitorTexts("bakery", { en, fr: right, hi: right, mfe: right, ar: right });
said("tries", { count: 2 });
// @ts-expect-error It needs the amount.
said("pay");
// @ts-expect-error It has no such value.
said("pay", { amount: "£1", sum: "£1" });
