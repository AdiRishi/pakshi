import { content, defineSite, field, form, records, single } from "pakshi";

import { languages } from "./languages";
import { sections } from "./sections";

export const timeZone = "Indian/Mauritius";

export const site = defineSite({
  name: "La Vigie",
  timeZone,
  languages,
  email: { from: "La Vigie <redaction@lavigie.example>" },
  data: {
    front: single({
      label: "La une",
      path: "/$language",
      fields: {
        leadId: field.reference({
          to: "stories",
          optional: true,
          label: "Article principal",
          help: "Sans choix, l’article suivant monte à cette place.",
        }),
        secondIds: field.reference({
          to: "stories",
          many: true,
          optional: true,
          label: "Les quatre articles dessous",
          help: "Quatre au plus, dans l’ordre de la page. Les places vides vont aux plus récents.",
        }),
      },
    }),
    alert: single({
      label: "Ligne rouge",
      fields: {
        shown: field.boolean({
          label: "En ligne",
          help: "Affiche la ligne rouge en haut de toutes les pages.",
        }),
        text: field.text({
          translated: true,
          optional: true,
          maxLength: 120,
          label: "Texte",
          help: "Une phrase. Sans texte anglais, les lecteurs anglophones voient le français.",
        }),
        storyId: field.reference({ to: "stories", optional: true, label: "Article à ouvrir" }),
      },
    }),
    stories: content({
      label: "Articles",
      path: "/$language/articles/$slug",
      fields: {
        title: field.text({ translated: true, maxLength: 140, label: "Titre" }),
        slug: field.slug({ from: "title", translated: true, label: "Adresse" }),
        standfirst: field.text({
          translated: true,
          multiline: true,
          optional: true,
          maxLength: 400,
          label: "Chapeau",
        }),
        section: field.select({ options: sections.map(({ name }) => name), label: "Rubrique" }),
        textLanguage: field.select({
          options: ["Français", "Kreol morisien"],
          default: "Français",
          label: "Langue du texte d’origine",
          help: "Pour une chronique en créole, écrivez-la dans la version française et choisissez Kreol ici.",
        }),
        photo: field.image({ optional: true, label: "Photo" }),
        photoCredit: field.text({
          optional: true,
          label: "Crédit de la photo",
          help: "Obligatoire dès qu’il y a une photo, par exemple « Anaïs Ramdin / La Vigie ».",
        }),
        photoCaption: field.text({ translated: true, optional: true, label: "Légende" }),
        authorIds: field.reference({ to: "authors", many: true, label: "Signature" }),
        body: field.richText({
          translated: true,
          optional: true,
          label: "Texte",
          // Studio shows these names to the reporters, and a block takes no label.
          blocks: {
            citation: {
              words: field.text({ multiline: true, label: "Citation" }),
              who: field.text({ label: "Qui parle" }),
            },
            photo: {
              image: field.image({ label: "Image" }),
              credit: field.text({ label: "Crédit" }),
              caption: field.text({ optional: true, label: "Légende" }),
            },
            faits: {
              title: field.text({ label: "Titre" }),
              lines: field.text({ multiline: true, label: "Faits", help: "Un par ligne." }),
            },
          },
        }),
        topicIds: field.reference({ to: "topics", many: true, optional: true, label: "Sujets" }),
        otherIds: field.reference({
          to: "stories",
          many: true,
          optional: true,
          label: "À lire ensuite",
          help: "Les places vides vont aux articles du même sujet, puis de la rubrique.",
        }),
        corrections: field.list({
          optional: true,
          label: "Corrections",
          help: "Donnez toujours l’heure et ce qui a changé. Les deux éditions montrent le même texte : écrivez-le aussi en anglais si l’article est traduit.",
          // Both should be required. Pakshi then refuses every later change of this file, because it
          // looks for them in the stories without a correction too.
          fields: {
            at: field.datetime({ optional: true, label: "Heure" }),
            text: field.text({ optional: true, multiline: true, label: "Ce qui a été corrigé" }),
          },
        }),
      },
      indexes: ["section"],
    }),
    authors: content({
      label: "Auteurs",
      path: "/$language/auteurs/$slug",
      fields: {
        name: field.text({ label: "Nom" }),
        slug: field.slug({ from: "name", label: "Adresse" }),
        role: field.text({ translated: true, optional: true, label: "Fonction" }),
        bio: field.text({ translated: true, multiline: true, optional: true }),
        portrait: field.image({ optional: true }),
      },
    }),
    topics: content({
      label: "Sujets",
      path: "/$language/sujets/$slug",
      fields: {
        name: field.text({ translated: true, label: "Nom" }),
        slug: field.slug({ from: "name", translated: true, label: "Adresse" }),
        intro: field.text({ translated: true, multiline: true, optional: true }),
      },
    }),
    tips: form({
      label: "Informations de lecteurs",
      fields: {
        message: field.text({ multiline: true, maxLength: 5000, label: "Message" }),
        contact: field.text({ optional: true, maxLength: 200, label: "Contact" }),
        photo: field.image({ optional: true }),
        document: field.file({
          optional: true,
          maxMb: 20,
          types: [
            "application/pdf",
            "application/msword",
            "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
          ],
        }),
      },
    }),
    readers: records({
      label: "Abonnés à la lettre",
      staff: "read",
      fields: {
        email: field.text({ format: "email" }),
        language: field.select({ options: languages }),
        confirmed: field.boolean(),
        confirm: field.privateLink({ path: "/lettre/confirmer/$token" }),
        stop: field.privateLink({ path: "/lettre/arreter/$token" }),
      },
      unique: ["email"],
      indexes: ["confirmed"],
    }),
  },
  search: { stories: ["title", "standfirst", "body"] },
});
