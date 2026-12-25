import { site } from "../site";

site.job("hello", {
  cron: "0 9 * * *",
  run: async () => console.log("hello from the job", site.today()),
});
