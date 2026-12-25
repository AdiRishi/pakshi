import type { ProjectStatus } from "@repo/cloud-contract";
import { readStatus } from "@repo/deploy";
import * as Effect from "effect/Effect";

import { describeMissingKeys } from "../cloud/missing-keys.ts";
import { withSiteOrProject } from "../with-site.ts";

const day = (date: Date) => date.toISOString().slice(0, 16).replace("T", " ");

function describe({
  name,
  live,
  working,
  refused,
  suspended,
  dataGoesAt,
  missingKeys,
  address,
  studio,
  restoring,
  rewind,
  earlier,
}: ProjectStatus) {
  if (!live && !working && !refused && !restoring && !suspended && !dataGoesAt)
    return `${name} isn't online yet. Run \`npx pakshi deploy\`.`;
  return [
    dataGoesAt
      ? `${name} is deleted, so visitors find no site. Its data goes on ${day(dataGoesAt)} UTC. Until then, an admin can bring it back on the project's page.`
      : suspended
        ? `Pakshi Cloud has suspended ${name}, so visitors find no site. Its data is still there.`
        : live
          ? `Release ${live.release} of ${name} is live at ${address}, since ${day(live.since)} UTC.`
          : `${name} isn't online yet.`,
    ...(live ? [`Studio is at ${studio}.`] : []),
    ...(working ? [`Something is happening now: ${working}.`] : []),
    ...(restoring && !working && !suspended && !dataGoesAt
      ? [
          "A restore hasn't finished, so not all of the data is there. Run `npx pakshi restore` again with the same folder.",
        ]
      : []),
    ...(refused ? [`The last deployment was refused: ${refused.reason}`] : []),
    ...(rewind?.undo && !dataGoesAt
      ? [
          `The records were taken back to ${rewind.to.toISOString()}. \`npx pakshi rewind ${rewind.undo.toISOString()}\` returns to those from before.`,
        ]
      : []),
    ...(live && !dataGoesAt ? describeMissingKeys(missingKeys) : []),
    ...(earlier.length && !suspended && !dataGoesAt
      ? [
          "`npx pakshi rollback <release>` brings one of these back:",
          ...earlier.map(
            ({ release, since, by }) =>
              `  ${release}  went live ${day(since)} UTC${by === null ? "" : `, by ${by}`}`,
          ),
        ]
      : []),
  ].join("\n");
}

export const status = withSiteOrProject(
  ({ name }) =>
    readStatus(name).pipe(
      Effect.map((data) => ({
        text: [
          `Release ${data.release} of ${name} is live at ${data.main}.`,
          `Its addresses are ${data.addresses.join(", ")}.`,
          `Studio and the Runtime (${data.runtime}) are at ${data.studio}.`,
          ...(data.unfinished
            ? ["The last deployment didn't finish. Run `pakshi deploy` again."]
            : []),
        ].join("\n"),
        data,
      })),
    ),
  ({ cloud, params }) =>
    Effect.map(cloud.project.status({ params }), (found) => ({
      text: describe(found),
      data: {
        ...found,
        dataGoesAt: found.dataGoesAt?.toISOString() ?? null,
        rewind: found.rewind && {
          ...found.rewind,
          to: found.rewind.to.toISOString(),
          undo: found.rewind.undo?.toISOString() ?? null,
        },
        live: found.live && { ...found.live, since: found.live.since.toISOString() },
        earlier: found.earlier.map((one) => ({ ...one, since: one.since.toISOString() })),
      },
    })),
);
