import { offlineAnswer } from "@repo/cloud-edge/names";
import { runtimeCompatibility } from "@repo/deploy/shared";

import { type Script, uploadScript } from "../account/scripts.ts";
import type { Project } from "../platform.ts";
import { writeOwner } from "./labels.ts";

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
export const uploadPlaceholder = (project: Project, script: Script) =>
  uploadScript(script, {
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
    tags: writeOwner(project.id),
  });
