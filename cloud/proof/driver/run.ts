// The Worker of `in-a-worker.ts`. It does what the Cloud site will do in a `site.workflow`.
import { openCloud, type Installation, type Project, type Wish } from "@repo/cloud-projects";
import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from "cloudflare:workers";

import { askBucket, isBucketAddress } from "./bucket.ts";

interface Bindings {
  readonly EDGE: Fetcher;
  readonly BUILDS: R2Bucket;
  readonly TOKEN: string;
  readonly MASTER_SECRET: string;
  readonly ACCOUNT: string;
  /** `null` if there are none. */
  readonly BUCKET_KEYS: string;
  readonly INSTALLATION: string;
}

export class Run extends WorkflowEntrypoint<
  Bindings,
  { readonly project: Project; readonly wanted: Wish }
> {
  override async run(
    { payload }: Readonly<WorkflowEvent<{ readonly project: Project; readonly wanted: Wish }>>,
    step: WorkflowStep,
  ) {
    const { EDGE, BUILDS, TOKEN, MASTER_SECRET, ACCOUNT, BUCKET_KEYS, INSTALLATION } = this.env;
    // SAFETY: The proof wrote it.
    const installation = JSON.parse(INSTALLATION) as Installation;
    // SAFETY: The proof wrote it.
    const keys = JSON.parse(BUCKET_KEYS) as { readonly id: string; readonly secret: string } | null;
    const cloud = openCloud({
      installation,
      account: ACCOUNT,
      token: TOKEN,
      masterSecret: MASTER_SECRET,
      bucketKeys: keys ?? { id: "none", secret: "none" },
      fetch: (input, init) => {
        const request = new Request(input, init);
        if (!keys && isBucketAddress(request.url)) return askBucket(request, BUILDS);
        const isProject = new URL(request.url).hostname.endsWith(`.${installation.studioDomain}`);
        return isProject ? EDGE.fetch(request) : fetch(request);
      },
    });
    for (let round = 1; ; round += 1) {
      const outcome = await step.do(`converge ${round}`, () =>
        cloud.converge(payload.project, {
          // Nobody else has deployed it.
          wanted: async () => ({ ...payload.wanted, known: Number.MAX_SAFE_INTEGER }),
        }),
      );
      if (outcome.status !== "later") return outcome;
      await step.sleep(`wait ${round}`, "1 minute");
    }
  }
}

export default { fetch: () => new Response("Not found", { status: 404 }) };
