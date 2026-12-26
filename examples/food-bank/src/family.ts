import { field } from "pakshi";

import { allergens } from "./rules";

/** What a partner fills in. */
export const familyFields = {
  name: field.text({ maxLength: 100 }),
  phone: field.text({ format: "phone" }),
  address: field.text({ maxLength: 300 }),
  postcode: field.text(),
  adults: field.number({ min: 1, default: 1 }),
  ages: field.text({ optional: true }),
  cannotEat: field.select({ options: allergens, many: true, optional: true }),
  noCooker: field.boolean(),
  noFridge: field.boolean(),
  note: field.text({ optional: true, maxLength: 500 }),
  how: field.select({ options: ["collect", "delivery"], default: "collect" }),
  day: field.date(),
};

interface Written {
  phone: string;
  postcode: string;
  adults: number;
  ages: string | null;
}

const tooMany = "Please call us about a household of this size.";

/**
 * One phone number and one postcode are always written the same way, because the phone number is how
 * we recognise a family that comes again. `mistakes` says what we can't read, by its input.
 */
export function tidyUp(written: Written) {
  const phone = written.phone.replaceAll(/[^\d+]/g, "").replace(/^(\+44|0044)0?/, "0");
  const postcode = written.postcode
    .toUpperCase()
    .replaceAll(/\s/g, "")
    .replace(/(.{3})$/, " $1");
  const ages = written.ages?.match(/\d+/g)?.map(Number) ?? [];
  const mistakes = {
    ...(!/^0\d{9,10}$/.test(phone) && {
      phone: "Write the whole number, such as 07700 900123.",
    }),
    ...(!/^[A-Z]{1,2}\d[A-Z\d]? \d[A-Z]{2}$/.test(postcode) && {
      postcode: "Write the whole postcode, such as PL18 9AB.",
    }),
    ...(written.adults > 15 && { adults: tooMany }),
    ...(ages.length > 15 && { ages: tooMany }),
    ...(ages.some((age) => age > 17) && { ages: "Count everybody of 18 or more as an adult." }),
  };
  return { phone, postcode, ages, mistakes };
}
