import { field } from "pakshi";

import { converge } from "../projects/converge";
import { site } from "../site";

/** After about an hour, the job for runs that died starts another one. */
const mostRounds = 18;
/** In minutes. After five without a sign of a run, that job takes it for dead. */
const longestWait = 4;

/**
 * Brings a project to what its record wants. The run holds nothing that the record and Cloudflare
 * don't have, so it can be lost at any point, or run twice.
 */
export const bringAbout = site.workflow("bring-about", {
  input: { projectId: field.text(), run: field.text() },
  async run({ input, step }) {
    for (let round = 1; round <= mostRounds; round += 1) {
      const next = await step.do(`converge ${round}`, () => converge(input, round));
      if (next === "done") return;
      if (next === "soon")
        await step.sleep(`wait ${round}`, new Date(site.now().getTime() + 10_000));
      if (next === "later")
        await step.sleep(`wait ${round}`, `${Math.min(round, longestWait)} minutes`);
    }
  },
});
