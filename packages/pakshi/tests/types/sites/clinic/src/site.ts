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
      },
      staffQuestions: true,
      notify: "staff",
    }),
  },
  accounts: { join: "anyone" },
  pages: { signIn: "/welcome", afterSignIn: "/contact" },
});
