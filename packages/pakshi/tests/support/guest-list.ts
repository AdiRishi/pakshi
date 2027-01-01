import { defineSite, field, records } from "pakshi";

export const school = () =>
  defineSite({
    name: "School",
    languages: ["en-GB"],
    timeZone: "Europe/London",
    data: { guests: records({ fields: { email: field.text({ format: "email" }) } }) },
  });

export async function* guestsOf(site: ReturnType<typeof school>) {
  for await (const row of site.system.data.guests.all()) yield { email: row.email };
}
