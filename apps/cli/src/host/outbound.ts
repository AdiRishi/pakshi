import { workerCompatibility } from "@repo/definition/hosting";
import {
  createWorker,
  findWorker,
  listDeployments,
  readVersion,
  uploadVersion,
} from "@repo/deploy";
import * as Effect from "effect/Effect";

import { outboundName } from "../hosted-workers.ts";
import { occupied } from "./account.ts";
import { HostError } from "./questions.ts";

// Cloudflare can refuse to switch versions of a Worker used for outbound requests.
const responder = {
  name: "index.js",
  content_type: "application/javascript+module",
  content_base64: Buffer.from(
    'export default { fetch() { return new Response("Not found", { status: 404 }); } };',
  ).toString("base64"),
};

export const ensureOutbound = Effect.fnUntraced(function* (
  prefix: string,
  directory: string,
  existing: Effect.Success<ReturnType<typeof findWorker>>,
) {
  const name = outboundName(prefix);
  const mark = `pakshi:outbound:${directory}`;
  const worker = existing ?? (yield* createWorker(name, mark, { workersDev: false }));
  if (!worker.tags.includes(mark)) return yield* occupied(name);
  const unsafe = new HostError({
    message: `Pakshi couldn't verify the private preview outbound Worker ${name}.`,
    advice: "Check its deployment, code, bindings and workers.dev settings before continuing.",
  });
  if (worker.subdomain.enabled !== false || worker.subdomain.previews_enabled !== false)
    return yield* unsafe;
  let [deployment] = yield* listDeployments(name);
  if (!deployment) {
    yield* uploadVersion(
      name,
      {
        main: responder.name,
        modules: [responder],
        compatibility: { date: workerCompatibility.compatibilityDate, flags: [] },
        bindings: [],
        assets: null,
        tag: "outbound",
      },
      { live: true, once: true },
    );
    [deployment] = yield* listDeployments(name);
  }
  const version = deployment?.versions[0];
  if (deployment?.versions.length !== 1 || version?.percentage !== 100) return yield* unsafe;
  const live = yield* readVersion(name, version.version_id, { withCode: true });
  if (
    live.bindings?.length ||
    live.modules?.length !== 1 ||
    live.main_module !== live.modules[0]?.name ||
    live.modules[0].content_base64 !== responder.content_base64
  )
    return yield* unsafe;
});
