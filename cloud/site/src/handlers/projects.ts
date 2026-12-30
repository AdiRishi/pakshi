import { begin } from "../people/beginning";
import { lookForOwners } from "../people/owners";
import { lookAtMainDomains } from "../projects/domains";
import { endOldPreviews } from "../projects/previews";
import { finishTransfers } from "../projects/transfer";
import { deleteForGood, start } from "../projects/wanted";
import { site } from "../site";

/** A run that lives says something before each wait, and waits at most four minutes. */
const silence = 5 * 60 * 1000;

site.job("start-dead-runs-again", {
  cron: "* * * * *",
  async run({ now }) {
    const lastSign = new Date(now.getTime() - silence);
    const dead = site.system.data.projects.all({
      where: { run: { not: null }, progressAt: { lt: lastSign } },
    });
    for await (const { id } of dead) await start(id);
  },
});

site.job("begin", { cron: "* * * * *", run: begin });

site.job("delete-projects-for-good", { cron: "13 * * * *", run: deleteForGood });

site.job("look-for-owners", { cron: "*/2 * * * *", run: lookForOwners });

site.job("end-old-previews", { cron: "*/5 * * * *", run: endOldPreviews });

site.job("look-at-main-domains", { cron: "* * * * *", run: lookAtMainDomains });

site.job("finish-transfers", { cron: "* * * * *", run: finishTransfers });
