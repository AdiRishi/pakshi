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
  return [
    "The new release no longer uses these saved values.",
    ...values.map(
      ({ place, entries, isInside }) =>
        `- ${place}, in ${countOf(entries)}${isInside ? ", nested field" : ""}`,
    ),
    "",
    `If you deploy now, the 30-day rollback window runs until ${dayOf(keptUntil)}. Use \`npx pakshi rollback\` to restore the current release during that time.`,
    "After that window, nightly cleanup permanently deletes each unused value once no supported release needs it.",
    ...(values.some(({ isInside }) => isInside)
      ? [
          "Editing a list or rich text can overwrite nested values sooner. Rollback does not undo edits.",
        ]
      : []),
    'If you renamed a field, give the new one renamedFrom with the old name, as in field.text({ renamedFrom: "price" }), and it keeps its values. If the old one had a renamedFrom already, leave that as it was.',
  ].join("\n");
}
