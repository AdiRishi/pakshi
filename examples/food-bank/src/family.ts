import { z } from "zod";

import { allergens } from "./rules";

const phone = z
  .string()
  .transform((text) => text.replaceAll(/[^\d+]/g, "").replace(/^(\+44|0044)0?/, "0"))
  .pipe(z.string().regex(/^0\d{9,10}$/, "Write the whole number, such as 07700 900123."));

const postcode = z
  .string()
  .transform((text) =>
    text
      .toUpperCase()
      .replaceAll(/\s/g, "")
      .replace(/(.{3})$/, " $1"),
  )
  .pipe(
    z
      .string()
      .regex(/^[A-Z]{1,2}\d[A-Z\d]? \d[A-Z]{2}$/, "Write the whole postcode, such as PL18 9AB."),
  );

const tooMany = "Please call us about a household of this size.";

const ages = z
  .string()
  .transform((text) => text.match(/\d+/g)?.map(Number) ?? [])
  .pipe(z.array(z.number().max(17, "Count everybody of 18 or more as an adult.")).max(15, tooMany));

/**
 * What a partner fills in. One phone number and one postcode are always written the same way,
 * because the phone number is how we recognise a family that comes again.
 */
export const familySchema = z.object({
  name: z.string().trim().min(1, "Write a name.").max(100),
  phone,
  address: z.string().trim().min(1, "Write the address.").max(300),
  postcode,
  adults: z.coerce
    .number<string>("Write a number.")
    .int("Write a whole number.")
    .min(1, "Somebody of 18 or more must live there.")
    .max(15, tooMany),
  ages,
  cannotEat: z.array(z.enum(allergens)),
  noCooker: z.boolean(),
  noFridge: z.boolean(),
  note: z.string().trim().max(500),
  delivery: z.boolean(),
  day: z.iso.date("Choose a day."),
});

export type Family = z.output<typeof familySchema>;
