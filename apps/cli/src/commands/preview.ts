import { NotNow, Refused } from "@repo/cloud-contract";
import { report } from "@repo/deploy";
import * as Effect from "effect/Effect";

import { buildSite } from "../build.ts";
import { pack, upload } from "../cloud/deploy.ts";
import { describePreview, previewData } from "../cloud/previews.ts";
import { type CloudProject, RetryCloudRequest } from "../cloud/site.ts";
import { withProject } from "../with-site.ts";

const reviewInstructions = ({ site, name }: CloudProject) =>
  `Each preview saves its own data. Pakshi simulates payments and sends email to a test inbox. Sign in at ${new URL(`/sites/${name}`, site).href} to open Studio or read the inbox for a preview.`;

const put = Effect.fnUntraced(function* (project: CloudProject, prebuilt: boolean) {
  const { cloud, params } = project;
  const {
    build,
    source: { commit, problem: sourceProblem },
  } = yield* upload(project, yield* Effect.flatMap(buildSite({ again: !prebuilt }), pack));
  yield* report("Creating a separate preview, which can take a minute");
  const { problem, ...created } = yield* cloud.project
    .preview({
      params,
      payload: { build, ...(commit !== null && { commit }) },
    })
    .pipe(
      // Every submission creates a new preview, even for the same build.
      Effect.provideService(RetryCloudRequest, false),
      Effect.catchTag(["HttpClientError", "SchemaError"], () =>
        Effect.fail(
          new NotNow({
            reason: `Pakshi couldn't confirm the preview of build ${build}. It can take a minute to appear. Check \`npx pakshi preview --list\` before trying again.`,
          }),
        ),
      ),
    );
  return {
    text: [
      describePreview(created),
      ...(problem === null ? [] : [problem]),
      reviewInstructions(project),
      ...(sourceProblem === null
        ? []
        : [`Pakshi Cloud couldn't save the source of this build. ${sourceProblem}`]),
    ].join("\n"),
    data: { ...previewData(created), problem, commit, sourceProblem },
  };
});

const list = Effect.fnUntraced(function* (project: CloudProject) {
  const { cloud, params, name } = project;
  const previews = yield* cloud.project.previews({ params });
  return {
    text: previews.length
      ? [...previews.map(describePreview), reviewInstructions(project)].join("\n\n")
      : `${name} has no active previews.`,
    data: { previews: previews.map(previewData) },
  };
});

const onlyPreview = Effect.fnUntraced(function* ({ cloud, params, name }: CloudProject) {
  const [first, second] = yield* cloud.project.previews({ params });
  if (!first) return yield* new Refused({ reason: `${name} has no active previews.` });
  if (second)
    return yield* new Refused({
      reason: `${name} has more than one active preview. Run \`npx pakshi preview --list\`, then \`npx pakshi preview --end <id>\`.`,
    });
  return first.id;
});

export const preview = Effect.fnUntraced(function* ({
  end,
  id,
  list: listing,
  prebuilt,
}: {
  readonly end: boolean;
  readonly id: string | null;
  readonly list: boolean;
  readonly prebuilt: boolean;
}) {
  if ((listing && end) || (prebuilt && (listing || end)) || (id !== null && !end))
    return yield* new Refused({
      reason:
        "Use `npx pakshi preview` with optional `--prebuilt`, `npx pakshi preview --list` or `npx pakshi preview --end <id>`.",
    });
  return yield* withProject(
    "This works only on Pakshi Cloud, and the site in this folder is in its owner's Cloudflare account. Nothing was changed.",
    Effect.fnUntraced(function* (project) {
      if (listing) return yield* list(project);
      if (!end) return yield* put(project, prebuilt);
      const selected = id ?? (yield* onlyPreview(project));
      yield* project.cloud.project
        .endPreview({ params: { ...project.params, preview: selected } })
        .pipe(
          Effect.catchTag("SchemaError", () =>
            Effect.fail(
              new Refused({ reason: "Use a preview ID from `npx pakshi preview --list`." }),
            ),
          ),
        );
      return { text: `Ended preview ${selected} of ${project.name}.`, data: { ended: selected } };
    }),
  );
});
