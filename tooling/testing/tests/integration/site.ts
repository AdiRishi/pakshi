import { type SiteDefinition, siteFormat } from "@repo/definition";

export const definition: SiteDefinition = {
  format: siteFormat,
  name: "A community centre",
  timeZone: "Europe/London",
  languages: ["en"],
  collections: {},
  pages: {},
  secrets: [],
  handlers: { events: [], jobs: [], actions: [], reports: [], workflows: [] },
};
