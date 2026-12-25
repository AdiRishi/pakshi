import { defineSite, field, single } from "pakshi";

export const site = defineSite({
  name: "Eastgate Food Bank",
  timeZone: "Europe/London",
  languages: ["en-GB"],
  email: { from: "office@eastgate.example" },
  data: {
    appeal: single({
      path: "/donate",
      fields: { headline: field.text(), story: field.richText() },
    }),
  },
  payments: { currencies: { GBP: "stripe" } },
});
