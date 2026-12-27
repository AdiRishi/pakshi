import { Refused } from "@repo/cloud-contract";
import { nothingToPreview } from "@repo/cloud-contract/preview";
import { report } from "@repo/deploy";
import * as Effect from "effect/Effect";

import { buildSite } from "../build.ts";
import { pack, upload } from "../cloud/deploy.ts";
import type { CloudProject } from "../cloud/site.ts";
import { day } from "../day.ts";
import type { Answer } from "../output.ts";
import { withProject } from "../with-site.ts";

const put = Effect.fnUntraced(function* (project: CloudProject, prebuilt: boolean) {
  const { cloud, name, params } = project;
  // Before the build, which takes long.
  const { live } = yield* cloud.project.status({ params });
  if (!live) return yield* new Refused({ reason: nothingToPreview(name) });
  const {
    build,
    source: { commit, problem: sourceProblem },
  } = yield* upload(project, yield* Effect.flatMap(buildSite({ again: !prebuilt }), pack));
  yield* report("Putting the preview at its address, which can take a minute");
  const { address, until, problem } = yield* cloud.project.preview({
    params,
    payload: { build, ...(commit !== null && { commit }) },
  });
  const answer: Answer = {
    text: [
      `A preview of this folder is at ${address} until ${day(until)} UTC. Visitors still get release ${live.release}.`,
      problem ??
        "Anybody with the link sees the preview, with the live content. Nothing is saved, sent or paid there.",
      ...(sourceProblem === null
        ? []
        : [
            `Its source isn't saved: ${sourceProblem} If you put this preview online, nobody can get the source of that release.`,
          ]),
    ].join("\n"),
    data: {
      address,
      until: until.toISOString(),
      release: live.release,
      problem,
      commit,
      sourceProblem,
    },
  };
  return answer;
});

const end = Effect.fnUntraced(function* ({ cloud, name, params }: CloudProject) {
  yield* cloud.project.endPreview({ params });
  const answer: Answer = { text: `${name} has no preview any more.`, data: { address: null } };
  return answer;
});

export const preview = ({
  end: isOver,
  prebuilt,
}: {
  readonly end: boolean;
  readonly prebuilt: boolean;
}) =>
  withProject(
    "This works only on Pakshi Cloud, and the site in this folder is in its owner's Cloudflare account. Nothing was changed.",
    (project) => {
      if (project.grant)
        return Effect.fail(
          new Refused({
            reason:
              "Hosted previews currently use live data. A project login can't create or end one. Run `npm run build` to build locally.",
          }),
        );
      return isOver ? end(project) : put(project, prebuilt);
    },
  );
