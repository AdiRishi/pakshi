import { type SiteDefinition, siteFormat } from "@repo/definition";

export const school: SiteDefinition = {
  format: siteFormat,
  name: "Clay School",
  timeZone: "Europe/London",
  languages: ["en"],
  collections: {},
  pages: {},
  secrets: [],
  handlers: { events: [], jobs: [], actions: [], reports: [], workflows: [] },
};
