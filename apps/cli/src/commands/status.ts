import type { ProjectStatus } from "@repo/cloud-contract";
import { nameOfPlace } from "@repo/definition/hosting";
import { readStatus } from "@repo/deploy";
import * as Effect from "effect/Effect";

import { describeMissingKeys } from "../cloud/missing-keys.ts";
import { day } from "../day.ts";
import { withSiteOrProject } from "../with-site.ts";

function describe({
  name,
  live,
  working,
  refused,
  suspended,
  dataGoesAt,
  missingKeys,
  preview,
  address,
  studio,
  visitors,
  restoring,
  notices,
  earlier,
}: ProjectStatus) {
  if (!live && !working && !refused && !restoring && !suspended && !dataGoesAt)
    return `${name} isn't online yet. Run \`npx pakshi deploy\`.`;
  return [
    dataGoesAt
      ? `${name} is deleted, so visitors find no site. Its data goes on ${day(dataGoesAt)} UTC. Until then, a lead of its team can bring it back on the project's page.`
      : suspended
        ? `${name} was taken offline, so visitors find no site. Its data is still there.`
        : live
          ? `Release ${live.release} of ${name} is live at ${address}, since ${day(live.since)} UTC.`
          : `${name} isn't online yet.`,
    ...(live ? [`Studio is at ${studio}.`] : []),
    ...(live && visitors ? [`Its database is near visitors in ${nameOfPlace(visitors)}.`] : []),
    ...(working ? [`Something is happening now: ${working}.`] : []),
    ...(refused ? [`The last deployment was refused: ${refused.reason}`] : []),
    ...notices.map(
      ({ title, text, command }) => `${title}. ${text}${command === null ? "" : `\n  ${command}`}`,
    ),
    ...(preview ? [`A preview is at ${preview.address} until ${day(preview.until)} UTC.`] : []),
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
          ...(data.visitors === null
            ? []
            : [`Its database is near visitors in ${nameOfPlace(data.visitors)}.`]),
          ...(data.unfinished
            ? ["The last deployment didn't finish. Run `npx pakshi deploy` again."]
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
          doneAt: found.rewind.doneAt?.toISOString() ?? null,
          undo: found.rewind.undo?.toISOString() ?? null,
        },
        preview: found.preview && {
          ...found.preview,
          until: found.preview.until.toISOString(),
        },
        live: found.live && { ...found.live, since: found.live.since.toISOString() },
        earlier: found.earlier.map((one) => ({ ...one, since: one.since.toISOString() })),
      },
    })),
);
