import { clearStaff } from "../people/studios";
import { endOldPreviews } from "../projects/previews";
import { site } from "../site";

/** Then the job goes on with those that are left. */
const mostRounds = 5;

/** Leaves whoever was removed no way into any project. */
export const clearStudios = site.workflow("clear-studios", {
  input: {},
  async run({ step }) {
    await step.do("end their previews", endOldPreviews);
    for (let round = 1; round <= mostRounds; round += 1) {
      if (await step.do(`ask all projects ${round}`, clearStaff)) return;
      await step.sleep(`wait ${round}`, "1 minute");
    }
  },
});

site.job("clear-studios-again", {
  cron: "*/5 * * * *",
  async run() {
    await clearStaff();
  },
});
