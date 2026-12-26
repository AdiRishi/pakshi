import { content, defineSite, field, records, single } from "pakshi";

export const site = defineSite({
  name: "Saanjh School of Singing",
  timeZone: "Asia/Kolkata",
  languages: ["en-IN"],
  email: { from: "hello@saanjh.example" },
  data: {
    courses: content({
      path: "/courses/$slug",
      fields: {
        title: field.text(),
        slug: field.slug({ from: "title" }),
        summary: field.text({ multiline: true }),
        cover: field.image({ optional: true }),
        price: field.money({ currency: "INR" }),
        modules: field.list({
          fields: {
            title: field.text(),
            lessons: field.list({
              fields: {
                title: field.text(),
                video: field.text({
                  format: "url",
                  private: true,
                  help: "The YouTube or Vimeo link.",
                }),
                pdf: field.file({ optional: true, private: true, types: ["application/pdf"] }),
              },
            }),
          },
        }),
      },
    }),
    membership: single({
      path: "/membership",
      fields: {
        title: field.text(),
        pitch: field.richText(),
        pricePerYear: field.money({ currency: "INR" }),
      },
    }),
    finishedLessons: records({
      owned: true,
      whenAccountDeleted: "delete",
      staff: "read",
      fields: {
        courseId: field.reference({ to: "courses", whenDeleted: "delete" }),
        lesson: field.text(),
      },
      unique: [["accountId", "lesson"]],
      indexes: ["createdAt"],
    }),
  },
  accounts: { join: "anyone" },
  payments: {
    currencies: { INR: "razorpay" },
    tax: { name: "GST", percent: 18, number: "27AAAAA0000A1Z5" },
  },
});
