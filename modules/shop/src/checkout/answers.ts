import { type PlaceForm, readPlace } from "@repo/addresses";
import type { Reader } from "@repo/definition/texts";
import { isEmailAddress } from "@repo/definition/values";
import {
  billingIn,
  type BillingMistakes,
  checkBilling,
  checkoutFieldLimit,
} from "@repo/invoices/checkout";
import { textIn } from "@repo/pages";

import { forVisitors } from "../texts/index.ts";
import type { Answers } from "./pay.ts";
import { deliveryOf, payByOf, type Quote } from "./quote.ts";

/** Everything that a buyer types or chooses, in the order of the page. */
export const fields = [
  "email",
  "name",
  "phone",
  "recipient",
  "country",
  "delivery",
  "payBy",
  "line1",
  "line2",
  "city",
  "region",
  "postcode",
] as const;
export type Field = (typeof fields)[number];
export type Typed = Readonly<Record<Field, string>> & Pick<Answers, "billing">;
export type Mistakes = { readonly [Name in Field]?: string } & BillingMistakes;

/** What a form has of these fields. */
export function typedIn(form: FormData): Partial<Typed> {
  const billing = billingIn(form);
  return {
    ...Object.fromEntries(
      fields.filter((name) => form.has(name)).map((name) => [name, textIn(form, name)]),
    ),
    ...(billing !== undefined && { billing }),
  };
}

/** What somebody typed, or what is known about them for what they didn't. */
export const completed = (typed: Partial<Typed>, known: Partial<Typed>): Typed => {
  const read = (name: Field) =>
    (typed[name] ?? known[name] ?? "").trim().slice(0, checkoutFieldLimit);
  return {
    email: read("email"),
    recipient: read("recipient"),
    billing: typed.billing === undefined ? (known.billing ?? null) : typed.billing,
    name: read("name"),
    phone: read("phone"),
    country: read("country"),
    delivery: read("delivery"),
    payBy: read("payBy"),
    line1: read("line1"),
    line2: read("line2"),
    city: read("city"),
    region: read("region"),
    postcode: read("postcode"),
  };
};

/** The name of the hidden field with the country whose fields a page has. */
export const fieldsOf = "fieldsOf";

/**
 * What somebody typed, for the country that they chose. A state and a postcode count only where they
 * were asked for: "GA" is Georgia in the US and Goa in India.
 */
export const typedFor = (country: string, from: string, typed: Typed): Typed => ({
  ...typed,
  country,
  ...(from !== country && { region: "", postcode: "" }),
});

/** Checks what the buyer typed. If nothing goes to them, the page says that beside the country. */
export function check(
  typed: Typed,
  quote: Quote,
  form: PlaceForm,
  /** The form of the billing address, for a company. */
  billTo: PlaceForm | null,
  reader: Reader,
): { readonly answers: Answers } | { readonly mistakes: Mistakes } {
  const say = forVisitors.in(reader);
  const delivery = deliveryOf(quote, typed.delivery);
  const isDelivered = delivery?.collects !== true;
  const { place, mistakes: inPlace } = readPlace(form, typed);
  const company = typed.billing && billTo && checkBilling(typed.billing, billTo, reader);
  const mistakes: Mistakes = {
    ...(isDelivered && inPlace),
    ...(isDelivered && form.needsPhone && !typed.phone && { phone: form.mistakes.missing }),
    ...(!typed.name && { name: form.mistakes.missing }),
    ...(!isEmailAddress(typed.email) && { email: say("emailWrong") }),
    ...company?.mistakes,
  };
  if (!delivery || Object.keys(mistakes).length > 0) return { mistakes };
  const { email, name, phone } = typed;
  return {
    answers: {
      email,
      name,
      phone: phone || null,
      recipient: isDelivered && typed.recipient ? typed.recipient : null,
      billing: company && company.buyer,
      address: isDelivered ? place : null,
      delivery,
      payBy: payByOf(quote, delivery, typed.payBy),
    },
  };
}
