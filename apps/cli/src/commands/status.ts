import type { ProjectStatus } from "@repo/cloud-contract";
import type { GivenUp } from "@repo/definition/deployment-api";
import { nameOfPlace } from "@repo/definition/hosting";
import { readStatus } from "@repo/deploy";
import * as Effect from "effect/Effect";

import { describeMissingKeys } from "../cloud/missing-keys.ts";
import { describePreview, previewData } from "../cloud/previews.ts";
import { day } from "../day.ts";
import { withSiteOrProject } from "../with-site.ts";

function describe({
  name,
  live,
  working,
  refused,
  takenOffline,
  dataGoesAt,
  missingKeys,
  previews,
  address,
  studio,
  visitors,
  restoring,
  notices,
  earlier,
}: ProjectStatus) {
  if (
    !live &&
    !working &&
    !refused &&
    !restoring &&
    !takenOffline &&
    !dataGoesAt &&
    !previews.length
  )
    return `${name} isn't online yet. Run \`npx pakshi deploy\`.`;
  return [
    dataGoesAt
      ? `${name} is deleted, so visitors find no site. Its data goes on ${day(dataGoesAt)} UTC. Until then, someone with permission to delete the site can restore it on the site's page.`
      : takenOffline
        ? `${takenOffline.by ?? "Somebody"} has ${live ? `taken ${name} offline, so visitors find no site. Its data is still there.` : `paused deployments of ${name}. It isn't online yet.`}${takenOffline.why ? ` The reason: ${takenOffline.why}` : ""}`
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
    ...previews.map(describePreview),
    ...(live && !dataGoesAt ? describeMissingKeys(missingKeys) : []),
    ...(earlier.length && !takenOffline && !dataGoesAt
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

/**
 * `null` is for a Runtime that couldn't say, and a site that isn't online has none. Only somebody with
 * the account can look for the ID in its logs.
 */
function describeProblems(
  problems: readonly GivenUp[] | null,
  { hasLogs }: { readonly hasLogs: boolean },
) {
  if (problems === null) return ["Pakshi's Runtime couldn't say whether something went wrong."];
  if (!problems.length) return [];
  return [
    "These failed in the last 30 days, and Pakshi has stopped trying them:",
    ...problems.map(({ what, count, at, request }) => {
      const often = count === 1 ? "once" : `${count} times`;
      const id = hasLogs && request !== null ? `, ID ${request}` : "";
      return `  ${what} failed ${often}, last on ${day(new Date(at))} UTC${id}`;
    }),
    "The first page of Studio says why, and lets staff try them again once the cause is gone.",
    ...(hasLogs && problems.some(({ request }) => request !== null)
      ? ["`npx pakshi failures <id>` shows what the logs have about one of them."]
      : []),
  ];
}
const dataOf = (problems: readonly GivenUp[] | null) =>
  problems?.map(({ since, at, ...one }) => ({
    ...one,
    since: new Date(since).toISOString(),
    at: new Date(at).toISOString(),
  })) ?? null;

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
            ? [
                "The deployment is unfinished. The active Runtime doesn't match the site's release. Wait for other deployments to finish, then run `npx pakshi deploy` from the source you want live.",
              ]
            : []),
          ...describeProblems(data.problems, { hasLogs: true }),
        ].join("\n"),
        data: { ...data, problems: dataOf(data.problems) },
      })),
    ),
  Effect.fnUntraced(function* ({ cloud, params, grant }) {
    const found = yield* cloud.project.status({ params });
    const { problems } = grant
      ? { problems: null }
      : found.live && !found.takenOffline && !found.dataGoesAt
        ? yield* cloud.project
            .problems({ params })
            .pipe(Effect.orElseSucceed(() => ({ problems: null })))
        : { problems: [] };
    return {
      text: grant
        ? describe(found)
        : [describe(found), ...describeProblems(problems, { hasLogs: false })].join("\n"),
      data: {
        ...found,
        problems: dataOf(problems),
        dataGoesAt: found.dataGoesAt?.toISOString() ?? null,
        rewind: found.rewind && {
          ...found.rewind,
          to: found.rewind.to.toISOString(),
          doneAt: found.rewind.doneAt?.toISOString() ?? null,
          undo: found.rewind.undo?.toISOString() ?? null,
        },
        previews: found.previews.map(previewData),
        live: found.live && { ...found.live, since: found.live.since.toISOString() },
        earlier: found.earlier.map((one) => ({ ...one, since: one.since.toISOString() })),
      },
    };
  }),
);
