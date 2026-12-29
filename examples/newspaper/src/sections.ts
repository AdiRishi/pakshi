/** Each section prints on its own coloured paper, like the bills outside a newsagent's. */
export const sections = [
  { slug: "politique", names: { fr: "Politique", en: "Politics" }, paper: "blue" },
  { slug: "economie", names: { fr: "Économie", en: "Economy" }, paper: "pink" },
  { slug: "societe", names: { fr: "Société", en: "Society" }, paper: "yellow" },
  { slug: "sport", names: { fr: "Sport", en: "Sport" }, paper: "orange" },
  { slug: "culture", names: { fr: "Culture", en: "Culture" }, paper: "lilac" },
] as const;

/** Stories keep the French name of their section. */
export type SectionName = (typeof sections)[number]["names"]["fr"];

export const sectionOf = (name: SectionName) =>
  sections.find(({ names }) => names.fr === name) ?? sections[0];
