import { forgetOldLogins } from "../command/logins";
import { site } from "../site";

site.job("forget-old-logins", { cron: "0 3 * * *", run: forgetOldLogins });
