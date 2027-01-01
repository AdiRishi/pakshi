import { minute } from "@repo/definition/time";

import { initializeMail } from "../installation/limits";
import { warnAboutProjects } from "../installation/project-warnings";
import {
  warnAboutWorkflows,
  warnAboutSearch,
  warnAboutMail,
  warnAboutAudio,
  warnAboutStorage,
} from "../installation/search-warnings";
import { finishAccessCleanups } from "../people/access-cleanups";
import { begin } from "../people/beginning";
import { retryAdministratorNotices, sendAdministratorNotices } from "../people/emails";
import { lookForOwners } from "../people/owners";
import { lookAtMainDomains } from "../projects/domains";
import { endOldPreviews } from "../projects/previews";
import { reconcileClaims } from "../projects/succession";
import { finishTransfers } from "../projects/transfer";
import { deleteForGood, start } from "../projects/wanted";
import { site } from "../site";

/** A run that lives says something before each wait, and waits at most four minutes. */
const silence = 5 * minute;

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

site.on("administrator.appointed", {
  name: "Notify installation administrators",
  async run({ noticeId }) {
    const notice = await site.system.data.administratorNotices.get({ id: noticeId });
    if (notice) await sendAdministratorNotices(notice);
  },
});

site.job("begin", {
  cron: "* * * * *",
  async run() {
    await Promise.all([begin(), retryAdministratorNotices()]);
  },
});

site.job("delete-projects-for-good", { cron: "13 * * * *", run: deleteForGood });

site.job("look-for-owners", { cron: "*/2 * * * *", run: lookForOwners });

site.job("end-old-previews", { cron: "*/5 * * * *", run: endOldPreviews });

site.job("look-at-main-domains", { cron: "* * * * *", run: lookAtMainDomains });

site.job("finish-transfers", { cron: "* * * * *", run: finishTransfers });

site.job("finish-access-cleanups", { cron: "* * * * *", run: finishAccessCleanups });

site.job("initialize-mail", { cron: "* * * * *", run: initializeMail });

site.job("remote-search-warnings", { cron: "*/5 * * * *", run: warnAboutSearch });

site.job("reconcile-studio-claims", { cron: "*/5 * * * *", run: reconcileClaims });
site.job("project-limit-warnings", { cron: "*/5 * * * *", run: warnAboutProjects });
site.job("audio-warnings", { cron: "*/5 * * * *", run: warnAboutAudio });
site.job("workflow-warnings", { cron: "*/5 * * * *", run: warnAboutWorkflows });
site.job("storage-warnings", { cron: "*/5 * * * *", run: warnAboutStorage });
site.job("mail-warnings", { cron: "*/5 * * * *", run: warnAboutMail });
