import { defineSite, field, single } from "pakshi";

export const site = defineSite({
  turnstile: true,
  name: "My site",
  timeZone: "Europe/London",
  languages: ["en-GB"],
  data: {
    home: single({ path: "/", fields: { headline: field.text({ default: "Welcome" }) } }),
  },
});
