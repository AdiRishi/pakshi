import { defineSite, field, records } from "pakshi";

export const site = defineSite({
  name: "Lagon Vivant",
  timeZone: "Indian/Mauritius",
  languages: ["en"],
  email: { from: "hello@photos.example" },
  data: {
    sightings: records({
      owned: true,
      whenAccountDeleted: "delete",
      fields: { photo: field.image(), species: field.text() },
    }),
  },
  accounts: { join: "anyone" },
});
