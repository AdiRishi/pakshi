import type { ProjectStatus } from "@repo/cloud-contract";
import { describeNoPayments } from "@repo/deploy";

/** What still has to be set before people can pay, one text for each company. */
export const describeMissingKeys = (keys: ProjectStatus["missingKeys"]) =>
  [...Map.groupBy(keys, ({ company }) => company)].map(([company, missing]) =>
    describeNoPayments(
      company,
      missing.map(({ name }) => name),
    ),
  );
