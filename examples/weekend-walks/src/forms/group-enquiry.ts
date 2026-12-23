import { defineForm } from "@pakshi/forms";

import { locales } from "../locale.ts";

export const groupEnquiry = defineForm({
  controls: [
    "text",
    "textarea",
    "email",
    "phone",
    "url",
    "integer",
    "number",
    "date",
    "checkbox",
    "choice",
    "multiChoice",
    "file",
  ],
  features: ["steps", "conditions"],
  locales,
  required: { email: "email", places: "integer" },
  initialQuestions: [
    {
      id: "email",
      control: "email",
      label: "Contact email",
      translations: { fr: { label: "Adresse e-mail de contact" } },
    },
    {
      id: "places",
      control: "integer",
      label: "How many places?",
      min: 1,
      translations: { fr: { label: "Combien de places ?" } },
    },
    {
      id: "preferredDate",
      control: "date",
      label: "Preferred date",
      translations: { fr: { label: "Date souhaitée" } },
    },
  ],
});
