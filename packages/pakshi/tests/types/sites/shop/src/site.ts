import { defineSite, field, records, single } from "pakshi";

export const site = defineSite({
  name: "Moor & Loom",
  timeZone: "Europe/London",
  languages: ["en-GB"],
  email: { from: "hello@moorandloom.example" },
  accounts: { join: "anyone" },
  data: {
    home: single({ path: "/", fields: { headline: field.text() } }),
    reviews: records({
      owned: true,
      whenAccountDeleted: "delete",
      moderated: { except: ["size"] },
      unique: [["accountId", "productId"]],
      fields: {
        productId: field.reference({ to: "shop/products", whenDeleted: "delete" }),
        stars: field.number({ min: 1, max: 5 }),
        words: field.text(),
        size: field.text({ optional: true }),
        email: field.text({ private: true }),
      },
    }),
  },
  payments: {
    currencies: { GBP: "stripe" },
    tax: { name: "VAT", percent: 20 },
  },
  pages: { order: "/order" },
  shop: {
    path: "/products/$slug",
    deliverTo: ["GB", "IE"],
    returns: {
      days: 14,
      reasons: ["Damaged"],
      shipping: [{ name: "Post", instructions: "Post to the pottery.", deduction: 400 }],
    },
    fields: { care: field.text({ optional: true, label: "Care instructions" }) },
  },
});
