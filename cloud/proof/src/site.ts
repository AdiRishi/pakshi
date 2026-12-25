import { defineSite, field, records } from "pakshi";

/** Uses each part of the edge once: a clock, a queue, an email and a workflow. */
export const site = defineSite({
  name: "Proof",
  timeZone: "Europe/London",
  languages: ["en-GB"],
  email: { from: "hello@proof.example" },
  data: {
    bookings: records({ fields: { name: field.text() }, unique: ["name"] }),
  },
});
