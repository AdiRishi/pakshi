import { field } from "pakshi";

import { findNewRuntimes } from "../runtimes";
import { site } from "../site";
import { releaseRuntime, rollOut, tryRuntime } from "../upgrades";

site.job("give-out-runtimes", {
  cron: "* * * * *",
  async run() {
    await findNewRuntimes();
    await rollOut();
  },
});

site.action("runtimes", "try", {
  label: "Try it on a project",
  input: { projectId: field.reference({ to: "projects", label: "Project" }) },
  confirm: "The project keeps the version before if this one doesn't work.",
  run: ({ record, input }) => tryRuntime(record.name, input.projectId),
});

site.action("runtimes", "release", {
  label: "Give it to all projects",
  confirm:
    "Four projects at a time get it, and each new deployment brings it. After three failures, the others keep what they have.",
  async run({ record }) {
    await releaseRuntime(record);
    return `All projects get ${record.name} from now on.`;
  },
});
