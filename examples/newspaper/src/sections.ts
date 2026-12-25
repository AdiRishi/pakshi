/**
 * Each section flies a flag of the International Code of Signals: Papa, Echo, Sierra, Juliett (for
 * "jeux") and Charlie. All five need only our blue, our red and the white of the paper.
 */
export const sections = [
  { slug: "politique", names: { fr: "Politique", en: "Politics" }, flag: "papa" },
  { slug: "economie", names: { fr: "Économie", en: "Economy" }, flag: "echo" },
  { slug: "societe", names: { fr: "Société", en: "Society" }, flag: "sierra" },
  { slug: "sport", names: { fr: "Sport", en: "Sport" }, flag: "juliett" },
  { slug: "culture", names: { fr: "Culture", en: "Culture" }, flag: "charlie" },
] as const;

/** Stories keep the French name of their section. */
export type SectionName = (typeof sections)[number]["names"]["fr"];

export type FlagName = (typeof sections)[number]["flag"] | "uniform";
