import { content, defineSite, field, single } from "pakshi";

import { languages } from "./languages";

export const site = defineSite({
  name: "Lagazet Moris",
  timeZone: "Indian/Mauritius",
  languages,
  data: {
    articles: content({
      path: "/$language/news/$slug",
      fields: {
        title: field.text({ translated: true, maxLength: 120 }),
        slug: field.slug({ from: "title", translated: true }),
        intro: field.text({ translated: true, multiline: true, maxLength: 300 }),
        photo: field.image(),
        sectionId: field.reference({ to: "sections" }),
        authorIds: field.reference({ to: "authors", many: true }),
        kind: field.select({ options: ["News", "Opinion"], default: "News" }),
        opinionBy: field.text({ optional: true, help: "Shown above an opinion piece." }),
        body: field.richText({
          translated: true,
          blocks: {
            photo: { photo: field.image(), caption: field.text({ optional: true }) },
            quote: { words: field.text({ multiline: true }), who: field.text() },
          },
        }),
      },
      showIf: { opinionBy: { kind: "Opinion" } },
      indexes: [["sectionId"]],
    }),
    sections: content({
      path: "/$language/$slug",
      fields: { name: field.text({ translated: true }), slug: field.slug({ from: "name" }) },
    }),
    authors: content({ fields: { name: field.text(), portrait: field.image({ optional: true }) } }),
    frontPage: single({
      path: "/$language",
      fields: { leadId: field.reference({ to: "articles", optional: true }) },
    }),
  },
});
