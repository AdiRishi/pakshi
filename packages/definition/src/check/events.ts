import type { SiteDefinition } from "../site/site.ts";

/** Pakshi sends events that start like these, or will. */
const taken = [
  "access",
  "account",
  "content",
  "delivery",
  "form",
  "invoice",
  "order",
  "payment",
  "product",
  "record",
  "refund",
  "return",
  "stock",
  "subscription",
] as const;
export type FirstWordOfPakshi = (typeof taken)[number];

const wordOf = (event: string) => taken.find((word) => event.startsWith(`${word}.`));
export const isOfPakshi = (event: string) => wordOf(event) !== undefined;

/** The events of a site and its extensions. Those of an extension have its key in front. */
export function checkEvents({ events = {} }: Pick<SiteDefinition, "events">) {
  return Object.entries(events).flatMap(([name, { fields }]) => {
    if ("eventId" in fields)
      return [
        `"${name}" can't have a field "eventId", because Pakshi gives each event one. Choose another name.`,
      ];
    if (!/^[a-z][a-zA-Z0-9_-]*(?:\.[a-z][a-zA-Z0-9_-]*)+$/u.test(name))
      return [
        `"${name}" can't be the name of an event. Write what it is about, a dot and what happened, as in "workshop.confirmed". Each part starts with a small letter and has only letters, digits, _ and -.`,
      ];
    const first = wordOf(name);
    return first
      ? [
          `Pakshi sends events that start with "${first}." itself. Choose another first word than in "${name}".`,
        ]
      : [];
  });
}
