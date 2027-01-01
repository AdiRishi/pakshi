import { content, defineSite, field, form, records, single } from "pakshi";

export const site = defineSite({
  name: "Harbour School",
  timeZone: "Australia/Sydney",
  languages: ["en-AU"],
  accounts: { join: "anyone" },
  email: { from: "desk@school.example" },
  payments: { currencies: { AUD: "stripe" } },
  shop: { deliverTo: ["AU"] },
  data: {
    home: single({ path: "/", fields: { title: field.text() } }),
    stories: content({ fields: { title: field.text() } }),
    enquiries: form({ fields: { message: field.text() } }),
    journals: records({
      owned: true,
      whenAccountDeleted: "delete",
      staff: "hidden",
      fields: { note: field.text() },
    }),
    bookings: records({ capacity: { max: 12 }, fields: { student: field.text() } }),
  },
  menus: { main: { label: "Navigation", default: [{ page: "home" }] } },
  search: { stories: { title: "both" } },
  secrets: ["DESK_KEY"],
  webhooks: { desk: { secret: "DESK_KEY" } },
});
