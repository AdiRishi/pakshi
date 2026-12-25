import { site } from "../site";

/** Reporters can get staff emails too, so this one says that a tip came and never what is in it. */
site.on("form.submitted", async () => {
  await site.email.send({
    to: "staff",
    subject: "Une information de lecteur attend",
    text: "Un rédacteur en chef peut la lire dans Studio, sous « Informations de lecteurs ».",
  });
});
