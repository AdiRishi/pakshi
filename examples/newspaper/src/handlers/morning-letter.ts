import { sendLetter } from "../letter";
import { site } from "../site";

site.job("morning-letter", { cron: "30 6 * * *", run: () => sendLetter() });
