import { defineSite, field, form } from "pakshi";

export const site = defineSite({
  name: "Harbour Dental",
  timeZone: "Europe/London",
  languages: ["en-GB"],
  email: { from: "desk@harbour.example" },
  data: {
    enquiries: form({
      fields: {
        name: field.text(),
        email: field.text({ format: "email" }),
        message: field.text({ multiline: true }),
        contact: field.group({ fields: { phone: field.text() }, optional: true }),
        triage: field.group({ fields: { note: field.text() }, visitor: "hidden", optional: true }),
      },
      staffQuestions: true,
      notify: "staff",
    }),
  },
  accounts: {
    join: "anyone",
    fields: {
      contactByPhone: field.boolean(),
      approved: field.boolean({ changeNeeds: "staff.edit" }),
    },
  },
  pages: { signIn: "/welcome", afterSignIn: "/contact" },
});
