import { field } from "pakshi";

import { answerFor } from "../operator/answer-for";
import { addFromCloudflare, lookAndWriteDown } from "../operator/write-down";
import { lookAtMainDomains } from "../projects/domains";
import { endOldPreviews } from "../projects/previews";
import { moveProject } from "../projects/transfer";
import { bringBack, deleteForGood, followRecord, start, suspend } from "../projects/wanted";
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

site.job("delete-projects-for-good", { cron: "13 * * * *", run: deleteForGood });

site.job("end-old-previews", { cron: "*/5 * * * *", run: endOldPreviews });

site.job("look-at-main-domains", { cron: "* * * * *", run: lookAtMainDomains });

site.action("projects", "suspend", {
  label: "Suspend",
  needs: "projects.edit",
  when: { suspended: false },
  confirm:
    "Visitors then find no site, and nobody can deploy. The data, the files and Studio stay.",
  async run({ record }) {
    await suspend(record);
    return `${record.name} goes offline now.`;
  },
});

site.action("projects", "bring-back", {
  label: "End the suspension",
  needs: "projects.edit",
  when: { suspended: true },
  confirm: "Visitors get the site again, as it was before.",
  async run({ record }) {
    await bringBack(record.id);
    return `${record.name} comes back now.`;
  },
});

// These two are for a project whose record and Cloudflare say different things.

site.action("projects", "write-down", {
  label: "Write down what visitors get",
  needs: "projects.edit",
  when: { trouble: { not: null }, run: null },
  confirm: "The record says then what Cloudflare has now. Nothing changes for visitors.",
  run: ({ record }) =>
    answerFor(async () => {
      const { live } = await lookAndWriteDown(record);
      return live
        ? `Visitors of ${record.name} get release ${live.release}, and the record says so now.`
        : `Visitors of ${record.name} get no site, and the record says so now.`;
    }),
});

site.action("projects", "make-as-recorded", {
  label: "Make Cloudflare as the record says",
  needs: "projects.edit",
  when: { trouble: { not: null }, run: null },
  confirm:
    "This brings back what is missing there. If visitors have a newer release than the record knows, they get the earlier one.",
  run: ({ record }) =>
    answerFor(async () => {
      await followRecord(record);
      return `${record.name} is compared and mended now.`;
    }),
});

site.action("projects", "move", {
  label: "Move it to another organization",
  needs: "projects.edit",
  confirm:
    "Nobody in the organization that it is in now can open it any more, and its deploy keys and its preview end. The site stays as it is.",
  input: { organizationId: field.reference({ to: "organizations", label: "Organization" }) },
  run: ({ record, input }) =>
    answerFor(async () => {
      if (input.organizationId === record.organizationId) return "It is there already.";
      await moveProject(record, input.organizationId);
      return `${record.name} has moved.`;
    }),
});

site.action("organizations", "limit", {
  label: "Set how many projects it can have",
  needs: "organizations.edit",
  confirm: "Projects that are there already stay, also if this is less.",
  input: { projectLimit: field.number({ min: 0, max: 1000, label: "Projects" }) },
  async run({ record, input }) {
    await site.system.data.organizations.update(record.id, input);
    return `${record.name} can have ${input.projectLimit} projects.`;
  },
});

site.action("organizations", "take-from-cloudflare", {
  label: "Take a project from Cloudflare",
  needs: "organizations.edit",
  confirm:
    "For a site that no project has after a restore. Its people can manage it again. Nothing changes for visitors.",
  input: {
    name: field.text({ label: "Project", help: 'As in "Compare with Cloudflare".' }),
    id: field.text({ label: "ID" }),
  },
  run: ({ record, input }) =>
    answerFor(async () => {
      await addFromCloudflare(record.id, input);
      return `${record.name} has the project ${input.name} now.`;
    }),
});
