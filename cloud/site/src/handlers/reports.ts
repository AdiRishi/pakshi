import { field } from "pakshi";

import { compareWithCloudflare } from "../reconcile";
import { site } from "../site";

site.report("cloudflare", {
  label: "Compare with Cloudflare",
  help: "What the records and Cloudflare don't agree about. It changes nothing. Look here after this site was restored from a backup.",
  columns: {
    what: field.text({ label: "What" }),
    things: field.text({ optional: true, label: "In Cloudflare" }),
    project: field.text({ optional: true, label: "Project" }),
  },
  rows: compareWithCloudflare,
});
