import { content, defineSite, field } from "pakshi";

import { seats } from "../../seats-package/index";

export const site = defineSite({
  name: "Port Louis Theatre",
  timeZone: "Indian/Mauritius",
  languages: ["en"],
  email: { from: "tickets@theatre.example" },
  data: {
    shows: content({
      path: "/shows/$slug",
      fields: {
        title: field.text(),
        slug: field.slug({ from: "title" }),
        starts: field.datetime(),
        price: field.money({ currency: "MUR" }),
      },
    }),
  },
  accounts: { join: "anyone" },
  payments: { currencies: { MUR: "mips" } },
  extensions: { seats: seats({ rows: 12, perRow: 20 }) },
});
