import { Refused } from "@repo/cloud-contract";
import { Progress } from "@repo/deploy";
import * as Effect from "effect/Effect";

import { buildSite } from "../build.ts";
import { upload } from "../cloud/deploy.ts";
import type { CloudProject } from "../cloud/site.ts";
import type { Answer } from "../output.ts";
import { withProject } from "../with-site.ts";

const put = Effect.fnUntraced(function* (project: CloudProject, prebuilt: boolean) {
  const { cloud, name, params } = project;
  // Before the build, which takes long.
  const { live } = yield* cloud.project.status({ params });
  if (!live)
    return yield* new Refused({
      reason: `${name} isn't online yet, so a preview has nothing to show. Deploy it first.`,
    });
  const build = yield* upload(project, yield* buildSite({ again: !prebuilt }));
  yield* (yield* Progress)("Putting the preview at its address, which can take a minute");
  const { address, until } = yield* cloud.project.preview({ params, payload: { build } });
  const day = until.toISOString().slice(0, 10);
  const answer: Answer = {
    text: `A preview of this folder is at ${address} until ${day}. Visitors still get release ${live.release}.\nAnybody with the link sees the preview, with the live content. Nothing is saved, sent or paid there.`,
    data: { address, until: until.toISOString(), release: live.release },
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
}) => withProject((project) => (isOver ? end(project) : put(project, prebuilt)));
