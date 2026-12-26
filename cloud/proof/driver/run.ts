// The Worker of `in-a-worker.ts`. It does what the Cloud site will do in a `site.workflow`.
import { Installation, openEngine, type Project, type Wish } from "@repo/cloud-projects";
import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from "cloudflare:workers";
import * as Schema from "effect/Schema";

interface Bindings {
  readonly EDGE: Fetcher;
  readonly BUILDS: R2Bucket;
  readonly DIRECTORY: KVNamespace;
  readonly TOKEN: string;
  readonly ACCOUNT: string;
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
    const { EDGE, BUILDS, DIRECTORY, TOKEN, ACCOUNT, INSTALLATION } = this.env;
    const installation = Schema.decodeSync(Schema.fromJsonString(Installation))(INSTALLATION);
    const cloud = openEngine({
      installation,
      account: ACCOUNT,
      token: TOKEN,
      builds: BUILDS,
      directory: DIRECTORY,
      runtime: () => Promise.reject(new Error("The proof has stored the versions already.")),
      fetch: (input, init) => {
        const request = new Request(input, init);
        const isProject = new URL(request.url).hostname.endsWith(
          `--studio.${installation.sitesDomain}`,
        );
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
