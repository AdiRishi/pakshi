import { offlineAnswer } from "@repo/cloud-edge/names";
import { runtimeCompatibility } from "@repo/deploy/shared";

import { type NewScript, type Script, uploadScript } from "../account/scripts.ts";
import type { Project } from "../platform.ts";
import { type SiteMark, writeSiteMark } from "./labels.ts";

const code = `import { WorkerEntrypoint } from "cloudflare:workers";

export default class extends WorkerEntrypoint {
  fetch() {
    return new Response("This site isn't online.", { status: 503 });
  }
  // The edge can still ask for up to a minute after the site has gone offline.
  runWorkflow() {
    return ${JSON.stringify(offlineAnswer)};
  }
}`;

/** Keeps the name and the secrets of a script that has no code yet, or no longer. */
export const placeholder = (mark: SiteMark): NewScript => ({
  main: "placeholder.js",
  modules: [
    {
      name: "placeholder.js",
      type: "application/javascript+module",
      bytes: new TextEncoder().encode(code),
    },
  ],
  compatibility: runtimeCompatibility,
  bindings: [],
  tags: writeSiteMark(mark),
});

export const uploadPlaceholder = (
  { id: project }: Project,
  script: Script,
  mark: Omit<SiteMark, "project"> = {},
) => uploadScript(script, placeholder({ project, ...mark }));
