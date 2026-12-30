import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Effect from "effect/Effect";

import { namesFor } from "../hosted-workers.ts";

export const bucketSettings = {
  lifecycleRules: [
    {
      id: "Default Multipart Abort Rule",
      enabled: true,
      abortMultipartUploadsTransition: { condition: { type: "Age", maxAge: 604800 } },
    },
  ],
} satisfies Cloudflare.R2.BucketProps;

export const storage = (prefix: string) =>
  Effect.gen(function* () {
    const names = namesFor(prefix);
    const directory = yield* Cloudflare.KV.Namespace("Directory", { title: `${prefix}-directory` });
    yield* Cloudflare.R2.Bucket("Builds", { name: names.builds, ...bucketSettings });
    const namespace = Cloudflare.WorkersForPlatforms.DispatchNamespace;
    yield* namespace("Sites", { name: names.sites });
    yield* namespace("Runtimes", { name: names.runtimes });
    yield* namespace("Candidates", { name: names.siteCandidates });
    yield* namespace("Previews", { name: names.previews });
    return { directory: directory.namespaceId };
  });
