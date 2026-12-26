import { field } from "pakshi";

import { findNewRuntimes } from "../operator/runtimes";
import { releaseRuntime, rollOut, tryRuntime } from "../operator/upgrades";
import { site } from "../site";

site.job("give-out-runtimes", {
  cron: "* * * * *",
  async run() {
    await findNewRuntimes();
    await rollOut();
  },
});

site.studio.button("runtimes", "try", {
  label: "Try it on a project",
  needs: "runtimes.edit",
  input: { projectId: field.reference({ to: "projects", label: "Project" }) },
  confirm: "The project keeps the version before if this one doesn't work.",
  run: ({ record, input }) => tryRuntime(record, input.projectId),
});

site.studio.button("runtimes", "release", {
  label: "Give it to all projects",
  needs: "runtimes.edit",
  when: { isOlder: false },
  confirm:
    "Four projects at a time get it, and each new deployment brings it. If it fails for too many, the others keep what they have.",
  async run({ record }) {
    await releaseRuntime(record);
    return `All projects get ${record.name} from now on.`;
  },
});

site.studio.button("runtimes", "go-back", {
  label: "Go back to it",
  needs: "runtimes.edit",
  when: { isOlder: true },
  confirm:
    "This version is older than the one that all projects get now. Four projects at a time go back to it, and each new deployment brings it.",
  async run({ record }) {
    await releaseRuntime(record);
    return `All projects go back to ${record.name}.`;
  },
});
