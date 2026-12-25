import { field } from "pakshi";

import { lookAtMainDomains } from "../domains";
import { endOldPreviews } from "../previews";
import { site } from "../site";
import { bringBack, deleteForGood, start, suspend } from "../wanted";

/** A run that lives says something before each wait, and waits at most four minutes. */
const silence = 5 * 60 * 1000;

site.job("start-dead-runs-again", {
  cron: "* * * * *",
  async run({ now }) {
    const lastSign = new Date(now.getTime() - silence);
    const dead = site.data.projects.all({
      where: { run: { not: null }, progressAt: { lt: lastSign } },
    });
    for await (const { id } of dead) await start(id);
  },
});

site.job("delete-projects-for-good", { cron: "13 * * * *", run: deleteForGood });

site.job("end-old-previews", { cron: "*/5 * * * *", run: endOldPreviews });

site.job("look-at-main-domains", { cron: "* * * * *", run: lookAtMainDomains });

site.action("projects", "suspend", {
  label: "Suspend",
  when: { suspended: false },
  confirm:
    "Visitors then find no site, and nobody can deploy. The data, the files and Studio stay.",
  async run({ record }) {
    await suspend(record.id);
    return `${record.name} goes offline now.`;
  },
});

site.action("projects", "bring-back", {
  label: "End the suspension",
  when: { suspended: true },
  confirm: "Visitors get the site again, as it was before.",
  async run({ record }) {
    await bringBack(record.id);
    return `${record.name} comes back now.`;
  },
});

site.action("organizations", "limit", {
  label: "Set how many projects it can have",
  confirm: "Projects that are there already stay, also if this is less.",
  input: { projectLimit: field.number({ min: 0, max: 1000, label: "Projects" }) },
  async run({ record, input }) {
    await site.data.organizations.update(record.id, input);
    return `${record.name} can have ${input.projectLimit} projects.`;
  },
});
