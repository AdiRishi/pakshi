import { content, defineSite, field, form, records, single } from "pakshi";

export const site = defineSite({
  name: "Tidewater Studio",
  timeZone: "Europe/London",
  languages: ["en-GB"],
  data: {
    home: single({
      path: "/",
      fields: { heading: field.text({ default: "Tidewater Studio" }) },
    }),
    posts: content({
      path: "/blog/$slug",
      fields: { title: field.text(), slug: field.slug({ from: "title" }) },
    }),
    enquiries: form({ fields: { text: field.text() } }),
    letters: records({ fields: { text: field.text() } }),
  },
});
