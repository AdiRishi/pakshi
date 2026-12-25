import { site } from "../site";

/** `notify` would put the tip itself into the email. The words of a source stay in Studio. */
site.on("form.submitted", async () => {
  await site.email.send({
    to: "staff",
    subject: "Une information de lecteur attend",
    text: "Un rédacteur en chef peut la lire dans Studio, sous « Informations de lecteurs ».",
  });
});
