import type { ProjectStatus } from "@repo/cloud-contract";

/** What still has to be set before people can pay, one text for each company. */
export const describeMissingKeys = (keys: ProjectStatus["missingKeys"]) =>
  [...Map.groupBy(keys, ({ company }) => company)].map(
    ([company, missing]) =>
      `Nobody can pay with ${company} yet. The site works without that. Once you have set these, people can pay, and you don't have to deploy again:\n${missing.map(({ name }) => `  npx pakshi secret set ${name}`).join("\n")}`,
  );
