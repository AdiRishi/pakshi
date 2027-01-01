import { content, defineSite, field, records, single } from "pakshi";

export const site = defineSite({
  name: "Cinéma Koz",
  timeZone: "Indian/Mauritius",
  languages: ["en-GB"],
  email: { from: "bonzour@cinemakoz.example" },
  payments: { currencies: { MUR: "mips" } },
  accounts: { join: "anyone" },
  search: {
    articles: { title: "both", opening: "both", rest: "fullText" },
    talks: { title: "both", transcript: "fullText" },
  },
  data: {
    plans: single({
      fields: {
        friendMonth: field.money({ currency: "MUR" }),
        friendYear: field.money({ currency: "MUR" }),
        patronMonth: field.money({ currency: "MUR" }),
        patronYear: field.money({ currency: "MUR" }),
      },
    }),
    evenings: content({
      path: "/evenings/$slug",
      fields: {
        film: field.text(),
        slug: field.slug({ from: "film" }),
        starts: field.datetime(),
        ends: field.datetime(),
        format: field.select({ options: ["In the hall", "Online"] }),
        callUrl: field.text({
          format: "url",
          private: true,
          optional: true,
          label: "Link to the call",
        }),
        price: field.money({ currency: "MUR" }),
        seats: field.number({ default: 60 }),
      },
      showIf: { callUrl: { format: "Online" } },
      capacity: { max: 1, during: ["starts", "ends"], where: { format: "In the hall" } },
    }),
    bookings: records({
      fields: {
        eveningId: field.reference({ to: "evenings" }),
        email: field.text({ format: "email" }),
        people: field.number({ min: 1, max: 6 }),
        link: field.privateLink({ path: "/bookings/$token" }),
      },
      capacity: { max: { eveningId: "seats" }, counts: "people" },
    }),
    articles: content({
      path: "/articles/$slug",
      fields: {
        title: field.text(),
        slug: field.slug({ from: "title" }),
        opening: field.richText(),
        rest: field.richText({
          private: true,
          blocks: { clip: { url: field.text({ format: "url" }) } },
        }),
      },
    }),
    talks: content({
      path: "/talks/$slug",
      fields: {
        title: field.text(),
        slug: field.slug({ from: "title" }),
        video: field.file({ types: ["video/mp4"], private: true }),
        transcript: field.transcript({ from: "video", private: true }),
      },
    }),
  },
});
