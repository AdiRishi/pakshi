import type { LeftBehind } from "@repo/definition";

const countOf = (entries: number) => (entries === 1 ? "1 entry" : `${entries} entries`);
const dayOf = (time: number) =>
  new Date(time).toLocaleDateString("en-GB", { dateStyle: "long", timeZone: "UTC" });

/**
 * What somebody has to know before a release goes online, such as saved values that it doesn't use, or
 * `null` if there is nothing. `found` is `null` if the live Runtime couldn't say.
 */
export function describeLeftBehind(found: LeftBehind | null) {
  if (!found)
    return "Pakshi can't say which saved values the new release leaves behind, because the live version of its Runtime didn't answer that. Compare `src/site.ts` with how it was at the last deployment, for example with `git diff`. A field or collection that is gone or has another name takes its values with it.";
  const { values, remarks, keptUntil } = found;
  const about = [...remarks, ...(values.length ? [describeUnused(values, keptUntil)] : [])];
  return about.length ? about.join("\n\n") : null;
}

function describeUnused(values: LeftBehind["values"], keptUntil: number) {
  const isDeleted = values.some(({ isInside }) => !isInside);
  const isKept = values.some(({ isInside }) => isInside);
  return [
    "The new release doesn't use these saved values any more:",
    ...values.map(
      ({ place, entries, isInside }) =>
        `- ${place}, in ${countOf(entries)}${isInside ? ", inside a list or a text" : ""}`,
    ),
    "",
    ...(isDeleted
      ? [
          `Pakshi keeps them until ${dayOf(keptUntil)} and deletes them in the night after that. Until then, \`npx pakshi rollback\` brings them back with the release that is live now.`,
        ]
      : []),
    ...(isKept ? ["Those inside a list or a text stay there until somebody saves it again."] : []),
    'If you renamed a field, give the new one renamedFrom with the old name, as in field.text({ renamedFrom: "price" }), and it keeps its values. If the old one had a renamedFrom already, leave that as it was.',
  ].join("\n");
}
