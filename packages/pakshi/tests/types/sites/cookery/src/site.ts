import { content, defineSite, field, money, records, single } from "pakshi";

export const site = defineSite({
  name: "Mill Street Cookery School",
  timeZone: "Europe/London",
  languages: ["en-GB"],
  email: { from: "hello@millstreet.example" },
  data: {
    home: single({ path: "/", fields: { headline: field.text({ default: "Cook with us" }) } }),
    recipes: content({
      path: "/recipes/$slug",
      fields: {
        title: field.text(),
        slug: field.slug({ from: "title" }),
        photo: field.image(),
        ingredients: field.richText(),
        steps: field.list({
          private: true,
          fields: { text: field.richText(), photo: field.image({ optional: true }) },
        }),
      },
    }),
    classes: content({
      path: "/classes/$slug",
      fields: {
        title: field.text(),
        slug: field.slug({ from: "title" }),
        starts: field.datetime(),
        recipeId: field.reference({ to: "recipes" }),
        price: field.money({ currency: "GBP" }),
        places: field.number({ min: 1, default: 8 }),
      },
    }),
    bookings: records({
      owned: true,
      whenAccountDeleted: "delete",
      fields: { classId: field.reference({ to: "classes" }) },
      unique: [["accountId", "classId"]],
      capacity: { max: { classId: "places" } },
    }),
  },
  accounts: { join: "anyone" },
  payments: { currencies: { GBP: "stripe" } },
});

export const clubPrice = money(48, "GBP");
