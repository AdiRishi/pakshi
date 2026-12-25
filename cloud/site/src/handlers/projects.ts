import { field } from "pakshi";

import { lookAtMainDomains } from "../domains";
import { takeOver } from "../reconcile";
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

site.action("projects", "take-over", {
  label: "Write down what visitors get",
  when: { run: null },
  confirm:
    "For a record that is older than Cloudflare after a restore of this site. It changes nothing for visitors.",
  async run({ record }) {
    const live = await takeOver(record);
    return live
      ? `Visitors of ${record.name} get release ${live.release}, and the record says so now.`
      : `Visitors of ${record.name} get no site, so nothing was changed.`;
  },
});

site.action("projects", "keep", {
  label: "Keep its data",
  when: { dataGoesAt: { not: null }, run: null },
  confirm: "The project isn't deleted any more. Visitors get its site again.",
  async run({ record }) {
    await start(record.id, { dataGoesAt: null, deletedBy: null, trouble: null });
    return `${record.name} stays.`;
  },
});

site.action("projects", "make-as-recorded", {
  label: "Make Cloudflare as the record says",
  when: { run: null },
  confirm:
    "This brings back what is missing there. If visitors have a newer release than the record knows, they get the earlier one.",
  async run({ record }) {
    await start(record.id);
    return `${record.name} is compared and mended now.`;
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
