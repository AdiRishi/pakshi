import { isAddress } from "@repo/email";

import type { Answers } from "./pay.ts";
import type { Quote } from "./quote.ts";
import type { checkoutWords } from "./words.ts";

const fields = [
  "email",
  "name",
  "phone",
  "country",
  "delivery",
  "line1",
  "line2",
  "city",
  "region",
  "postcode",
] as const;
type Field = (typeof fields)[number];
export type Typed = Readonly<Record<Field, string>>;
export type Mistakes = { readonly [Name in Field]?: string };

const longest = 200;

/** What somebody typed, or what is known about them for what they didn't. */
export const readTyped = (form: FormData, known: Partial<Typed> = {}): Typed => {
  const read = (name: Field) => {
    const value = form.get(name);
    return value === null || value instanceof File
      ? (known[name] ?? "")
      : value.trim().slice(0, longest);
  };
  return {
    email: read("email"),
    name: read("name"),
    phone: read("phone"),
    country: read("country"),
    delivery: read("delivery"),
    line1: read("line1"),
    line2: read("line2"),
    city: read("city"),
    region: read("region"),
    postcode: read("postcode"),
  };
};

/** Where the post doesn't arrive without one. */
const withPostcodes = new Set(
  "AT AU BE BR CA CH CN CZ DE DK EE ES FI FR GB GR HR HU IN IT JP KR LT LU LV MX MY NL NO NZ PH PL PT RO SE SG SI SK TH TR TW US ZA".split(
    " ",
  ),
);
export const needsPostcode = (country: string) => withPostcodes.has(country);

/** What an order can't go without. `country` is `null` if the buyer collects it. */
export function missingIn(
  typed: Pick<Typed, "name" | "line1" | "city" | "postcode">,
  country: string | null,
) {
  const required = [
    "name",
    ...(country === null ? [] : (["line1", "city"] as const)),
    ...(country !== null && needsPostcode(country) ? (["postcode"] as const) : []),
  ] as const;
  return required.filter((name) => !typed[name].trim());
}

/** Checks what the buyer typed, for the ways of delivery that the page showed. */
export function check(
  typed: Typed,
  { deliveries, country }: Quote,
  say: (typeof checkoutWords)["en"],
): { readonly answers: Answers } | { readonly mistakes: Mistakes } {
  const delivery = deliveries.find(({ id }) => id === typed.delivery);
  const isDelivered = delivery?.collects !== true;
  const mistakes: Mistakes = {
    ...Object.fromEntries(
      missingIn(typed, isDelivered ? country : null).map((name) => [name, say.missing]),
    ),
    ...(!isAddress(typed.email) && { email: say.emailWrong }),
    ...(!delivery && { delivery: say.choose }),
  };
  if (!delivery || Object.keys(mistakes).length > 0) return { mistakes };
  const { email, name, phone, line1, line2, city, region, postcode } = typed;
  return {
    answers: {
      email,
      name,
      phone: phone || null,
      address: isDelivered ? { line1, line2, city, region, postcode, country } : null,
      delivery,
    },
  };
}
