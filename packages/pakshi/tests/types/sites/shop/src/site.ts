import { defineSite, field, single } from "pakshi";

export const site = defineSite({
  name: "Moor & Loom",
  timeZone: "Europe/London",
  languages: ["en-GB"],
  email: { from: "hello@moorandloom.example" },
  data: { home: single({ path: "/", fields: { headline: field.text() } }) },
  payments: {
    currencies: { GBP: "stripe" },
    tax: { name: "VAT", percent: 20, number: "GB123456789" },
  },
  shop: {
    path: "/products/$slug",
    deliverTo: ["GB", "IE"],
    fields: { care: field.text({ optional: true, label: "Care instructions" }) },
  },
});
