import { field } from "pakshi";

import { converge } from "../converge";
import { site } from "../site";

/** After an hour, the job for runs that died starts another one. */
const mostRounds = 60;

/**
 * Brings a project to what its record wants. The run holds nothing that the record and Cloudflare
 * don't have, so it can be lost at any point, or run twice.
 */
export const bringAbout = site.workflow("bring-about", {
  input: { projectId: field.text(), run: field.text() },
  async run({ input, step }) {
    for (let round = 1; round <= mostRounds; round += 1) {
      if (await step.do(`converge ${round}`, () => converge(input, round))) return;
      await step.sleep(`wait ${round}`, "1 minute");
    }
  },
});
