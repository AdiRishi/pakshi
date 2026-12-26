import { findNewRuntimes } from "../installation/runtimes";
import { rollOut } from "../installation/upgrades";
import { site } from "../site";

site.job("give-out-runtimes", {
  cron: "* * * * *",
  async run() {
    await findNewRuntimes();
    await rollOut();
  },
});
