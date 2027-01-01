export const kiln = {
  name: "Kiln",
  timeZone: "Europe/London",
  languages: ["en-GB"],
  data: {},
  email: { from: "hello@kiln.example" },
  payments: { currencies: { GBP: "stripe" } },
  shop: { deliverTo: ["GB"] },
} as const;
