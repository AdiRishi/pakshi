/**
 * Each section flies a flag of the International Code of Signals: Papa, Echo, Sierra, Juliett (for
 * "jeux") and Charlie. All five need only our blue, our red and the white of the paper.
 */
export const sections = [
  { slug: "politique", name: "Politique", english: "Politics", flag: "papa" },
  { slug: "economie", name: "Économie", english: "Economy", flag: "echo" },
  { slug: "societe", name: "Société", english: "Society", flag: "sierra" },
  { slug: "sport", name: "Sport", english: "Sport", flag: "juliett" },
  { slug: "culture", name: "Culture", english: "Culture", flag: "charlie" },
] as const;

export type SectionName = (typeof sections)[number]["name"];

export type FlagName = (typeof sections)[number]["flag"] | "uniform";
