import { field } from "pakshi";

import { answerFor } from "../operator/answer-for";
import { markDifferences, reportDifferences, writeDownAll } from "../operator/reconcile";
import { lookForRestore, tellLeads } from "../operator/restores";
import { site } from "../site";

site.studio.report("cloudflare", {
  label: "Compare with Cloudflare",
  needs: "restores.read",
  help: "What the records and Cloudflare don't agree about. It changes nothing.",
  columns: {
    what: field.text({ label: "What" }),
    things: field.text({ optional: true, label: "In Cloudflare" }),
    project: field.text({ optional: true, label: "Project" }),
    projectId: field.text({ optional: true, label: "ID" }),
  },
  rows: reportDifferences,
});

// A restore to a moment after the last look goes unnoticed, so it looks often.
site.job("look-for-a-restore", { cron: "* * * * *", run: lookForRestore });

site.job("compare-with-cloudflare", { cron: "17 4 * * *", run: markDifferences });

site.studio.button("restores", "write-down-all", {
  label: "Write down what visitors get, for all projects",
  needs: "restores.edit",
  confirm: "Each record says then what Cloudflare has now. Nothing changes for visitors.",
  run: () =>
    answerFor(async () => {
      const { done, problems } = await writeDownAll();
      return [`${done} records say now what Cloudflare has.`, ...problems].join("\n");
    }),
});

site.studio.button("restores", "tell-leads", {
  label: "Tell the leads",
  needs: "restores.edit",
  when: { toldAt: null },
  confirm:
    "Every lead and administrator gets one email. It says from when the records are, and asks them to look at their people and deploy keys.",
  async run({ record }) {
    return `${await tellLeads(record)} people get an email.`;
  },
});
