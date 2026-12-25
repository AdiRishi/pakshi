import { content, defineSite, field, records } from "pakshi";

export const site = defineSite({
  name: "Hafod Riding Stables",
  timeZone: "Europe/London",
  languages: ["en-GB"],
  email: { from: "ffion@hafod.example" },
  data: {
    films: content({
      path: "/films/$slug",
      fields: {
        title: field.text(),
        slug: field.slug({ from: "title" }),
        video: field.file({ private: true }),
      },
    }),
    teachers: content({ fields: { name: field.text() } }),
    lessons: records({
      fields: {
        teacherId: field.reference({ to: "teachers" }),
        starts: field.datetime(),
        ends: field.datetime(),
        name: field.text(),
        email: field.text({ format: "email" }),
        link: field.privateLink({ path: "/lesson/$token" }),
      },
      capacity: [
        // A teacher can't be in two places.
        { max: 1, per: ["teacherId"], during: ["starts", "ends"] },
        // The arena fits two lessons.
        { max: 2, during: ["starts", "ends"] },
      ],
    }),
    horses: records({
      fields: {
        name: field.text(),
        ownerName: field.text(),
        ownerEmail: field.text({ format: "email" }),
        monthly: field.money({ currency: "GBP" }),
        notes: field.list({
          optional: true,
          fields: { date: field.date(), note: field.text({ multiline: true }) },
        }),
        link: field.privateLink({ path: "/horse/$token" }),
      },
    }),
  },
  accounts: { join: "anyone" },
  payments: { currencies: { GBP: "stripe" } },
});
