import { defineForm } from "@pakshi/forms";

export const groupEnquiry = defineForm({
  controls: ["text", "integer", "date", "choice"],
  required: { email: "text", places: "integer" },
  initialQuestions: [
    { id: "email", control: "text", label: "Contact email" },
    { id: "places", control: "integer", label: "How many places?", min: 1 },
    { id: "preferredDate", control: "date", label: "Preferred date" },
  ],
});
