import { defineSite, field, records, single } from "pakshi";

export const site = defineSite({
  name: "Asha & Tom",
  timeZone: "Asia/Kolkata",
  languages: ["en-IN"],
  email: { from: "asha@ashaandtom.example" },
  data: {
    wedding: single({
      fields: {
        headline: field.text({ default: "Asha & Tom" }),
        story: field.richText(),
        photo: field.image(),
        replyBy: field.date({ help: "Guests can change their answer until the end of this day." }),
        places: field.list({
          fields: { event: field.text(), where: field.text(), starts: field.datetime() },
        }),
      },
    }),
    households: records({
      fields: {
        name: field.text({ label: "Household", help: "Such as The Mehtas" }),
        email: field.text({ format: "email" }),
        invitation: field.privateLink({ path: "/reply/$token" }),
        guests: field.list({
          fields: {
            name: field.text(),
            comesTo: field.select({
              options: ["Mehndi", "Ceremony", "Reception"],
              many: true,
              optional: true,
            }),
            eats: field.select({
              options: ["Vegetarian", "Vegan", "Jain", "Everything"],
              optional: true,
            }),
          },
        }),
        repliedAt: field.datetime({ optional: true, readOnly: true }),
      },
      indexes: ["repliedAt"],
    }),
  },
});
