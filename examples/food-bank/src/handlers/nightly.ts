import { countForCouncil } from "../server/council";
import { forgetFamilies } from "../server/referrals";
import { site } from "../site";

site.job("council-numbers", { cron: "0 2 * * *", run: countForCouncil });

site.job("forget-families", { cron: "0 3 * * *", run: forgetFamilies });
