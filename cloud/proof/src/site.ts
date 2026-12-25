import { content, defineSite, field, records } from "pakshi";

/** Uses each part of the edge once: a clock, a queue, an email and a workflow. */
export const site = defineSite({
  name: "Proof",
  timeZone: "Europe/London",
  languages: ["en-GB"],
  email: { from: "hello@proof.example" },
  data: {
    bookings: records({ fields: { name: field.text() }, unique: ["name"] }),
    talks: content({
      path: "/talks/$slug",
      fields: {
        title: field.text(),
        slug: field.slug({ from: "title" }),
        body: field.text({ multiline: true }),
      },
    }),
  },
  search: { talks: ["title", "body"] },
  // Nobody can buy anything. It only makes the Runtime take the notices of all three.
  payments: {
    currencies: __EDITION__ === "selling" ? { GBP: "stripe", INR: "razorpay", MUR: "mips" } : {},
  },
});
