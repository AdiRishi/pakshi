import { content, defineSite, field, records, single } from "pakshi";

export const site = defineSite({
  name: "Cwm Glas Bunkhouse",
  timeZone: "Europe/London",
  languages: ["en-GB"],
  email: { from: "stay@cwmglas.example" },
  data: {
    home: single({
      path: "/",
      fields: { headline: field.text({ default: "Cwm Glas Bunkhouse" }) },
    }),
    walks: content({
      path: "/walks/$slug",
      fields: { title: field.text(), slug: field.slug({ from: "title" }), story: field.richText() },
    }),
    dorms: content({ fields: { name: field.text(), beds: field.number({ min: 1 }) } }),
    seasons: content({
      fields: {
        name: field.text(),
        starts: field.date(),
        nightly: field.money({ currency: "GBP" }),
      },
    }),
    stays: records({
      fields: {
        dormId: field.reference({ to: "dorms" }),
        arrives: field.date(),
        leaves: field.date({ help: "The morning they go home." }),
        people: field.number({ min: 1 }),
        name: field.text(),
        email: field.text({ format: "email", optional: true }),
        total: field.money({ currency: "GBP" }),
        owed: field.money({ currency: "GBP" }),
        link: field.privateLink({ path: "/stay/$token" }),
      },
      capacity: { max: { dormId: "beds" }, during: ["arrives", "leaves"], counts: "people" },
    }),
    lockers: records({ fields: { name: field.text() }, capacity: { max: 10 } }),
  },
  payments: { currencies: { GBP: "stripe" } },
});
