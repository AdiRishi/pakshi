import { content, defineSite, field, form, records, single } from "pakshi";

import { languages } from "./languages";
import { sections } from "./sections";

export const timeZone = "Indian/Mauritius";

export const site = defineSite({
  name: "La Vigie",
  timeZone,
  languages,
  email: { from: "La Vigie <redaction@lavigie.example>" },
  // The page that says what is wrong with a tip.
  pages: {
    look: {
      accent: "#c9261a",
      background: "#f5f7f9",
      text: "#13275c",
      font: 'Charter, "Bitstream Charter", "Noto Serif", Cambria, Georgia, serif',
      headingFont: 'Rockwell, "Noto Serif", Georgia, serif',
    },
  },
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
          max: 4,
          optional: true,
          label: "Les quatre articles dessous",
          help: "Dans l’ordre de la page. Les places vides vont aux plus récents.",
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
        section: field.select({
          options: sections.map(({ names }) => names.fr),
          label: "Rubrique",
        }),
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
          label: "Texte",
          blocks: {
            quote: {
              label: "Citation signée",
              fields: {
                words: field.text({ multiline: true, label: "Citation" }),
                who: field.text({ label: "Qui parle" }),
              },
            },
            photo: {
              label: "Photo créditée",
              fields: {
                image: field.image({ label: "Image" }),
                credit: field.text({ label: "Crédit" }),
                caption: field.text({ optional: true, label: "Légende" }),
              },
            },
            facts: {
              label: "Encadré de faits",
              fields: {
                title: field.text({ label: "Titre" }),
                lines: field.text({ multiline: true, label: "Faits", help: "Un par ligne." }),
              },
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
          help: "Les deux éditions montrent le même texte : écrivez-le aussi en anglais si l’article est traduit.",
          fields: {
            at: field.datetime({ label: "Heure" }),
            text: field.text({ multiline: true, label: "Ce qui a été corrigé" }),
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
      // The email only says that a tip waits. What a source writes stays in Studio.
      notify: "staff",
      fields: {
        message: field.text({
          multiline: true,
          maxLength: 5000,
          private: true,
          label: "Message",
        }),
        contact: field.text({ optional: true, maxLength: 200, private: true, label: "Contact" }),
        photo: field.image({ optional: true, private: true }),
        document: field.file({
          optional: true,
          private: true,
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
        email: field.text({ format: "email", label: "Adresse e-mail" }),
        language: field.select({ options: languages, label: "Langue" }),
        confirmed: field.boolean({ label: "Confirmé" }),
        confirm: field.privateLink({
          path: "/lettre/confirmer/$token",
          label: "Lien pour confirmer",
        }),
        stop: field.privateLink({ path: "/lettre/arreter/$token", label: "Lien pour arrêter" }),
      },
      unique: ["email"],
      indexes: ["confirmed"],
    }),
  },
  search: { stories: ["title", "standfirst", "body"] },
});
