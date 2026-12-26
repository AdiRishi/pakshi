import { markDifferences } from "../installation/reconcile";
import { lookForRestore } from "../installation/restores";
import { site } from "../site";

// A restore to a moment after the last look goes unnoticed, so it looks often.
site.job("look-for-a-restore", { cron: "* * * * *", run: lookForRestore });

site.job("compare-with-cloudflare", { cron: "17 4 * * *", run: markDifferences });
