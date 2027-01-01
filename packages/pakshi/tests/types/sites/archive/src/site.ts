import { content, defineSite, field } from "pakshi";

export const site = defineSite({
  name: "A teacher's archive",
  timeZone: "Asia/Kolkata",
  languages: ["en-IN"],
  data: {
    talks: content({
      path: "/talks/$slug",
      fields: {
        title: field.text(),
        slug: field.slug({ from: "title" }),
        video: field.file({ types: ["video/mp4"] }),
        transcript: field.transcript({ from: "video" }),
      },
    }),
    quotes: content({
      path: "/quotes/$slug",
      fields: { words: field.text({ multiline: true }), slug: field.slug({ from: "words" }) },
    }),
    essays: content({
      path: "/essays/$slug",
      fields: { title: field.text(), slug: field.slug({ from: "title" }), body: field.richText() },
    }),
  },
  search: {
    talks: { title: "both", transcript: "both" },
    quotes: { words: "fullText" },
    essays: { title: "both", body: "both" },
  },
});
