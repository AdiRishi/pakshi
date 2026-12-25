// The Worker of `in-a-worker.ts`. It does what the Cloud site will do in a `site.workflow`.
import { openCloud, type Installation, type Project, type Wanted } from "@repo/cloud-projects";
import { WorkflowEntrypoint, type WorkflowEvent, type WorkflowStep } from "cloudflare:workers";

interface Bindings {
  readonly EDGE: Fetcher;
  readonly TOKEN: string;
  readonly MASTER_SECRET: string;
  readonly ACCOUNT: string;
  readonly INSTALLATION: string;
}

export class Run extends WorkflowEntrypoint<
  Bindings,
  { readonly project: Project; readonly wanted: Wanted }
> {
  override async run(
    { payload }: Readonly<WorkflowEvent<{ readonly project: Project; readonly wanted: Wanted }>>,
    step: WorkflowStep,
  ) {
    const { EDGE, TOKEN, MASTER_SECRET, ACCOUNT, INSTALLATION } = this.env;
    // SAFETY: The proof wrote it.
    const installation = JSON.parse(INSTALLATION) as Installation;
    const cloud = openCloud({
      installation,
      account: ACCOUNT,
      token: TOKEN,
      masterSecret: MASTER_SECRET,
      uploadKeys: { id: "none", secret: "none" },
      fetch: (input, init) => {
        const request = new Request(input, init);
        const isProject = new URL(request.url).hostname.endsWith(`.${installation.studioDomain}`);
        return isProject ? EDGE.fetch(request) : fetch(request);
      },
    });
    for (let round = 1; ; round += 1) {
      const outcome = await step.do(`converge ${round}`, () =>
        cloud.converge(payload.project, { wanted: async () => payload.wanted }),
      );
      if (outcome.status !== "later") return outcome;
      await step.sleep(`wait ${round}`, "1 minute");
    }
  }
}

export default { fetch: () => new Response("Not found", { status: 404 }) };
