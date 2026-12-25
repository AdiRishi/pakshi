/**
 * The form of a site's definition, and of the messages between the site and the Runtime. The build
 * writes it into the definition, and each message belongs to a release, which has one. Add 1 for a
 * change that a Runtime or a site of the version before can't read.
 */
export const siteFormat = 1;

export interface FormatRange {
  readonly oldest: number;
  readonly newest: number;
}

/** What the Runtime of this version works with. */
export const acceptedFormats: FormatRange = { oldest: 1, newest: siteFormat };

/** Why a Runtime can't run a release with this format, and what to do. `null` if it can. */
export function refuseFormat(format: number, { oldest, newest }: FormatRange) {
  if (format > newest)
    return "This release needs a newer version of Pakshi's Runtime. Update `@pakshi/cli` and deploy again. On Pakshi Cloud, build the site with an earlier version of `pakshi`.";
  if (format < oldest)
    return "This release was built with a version of `pakshi` that the Runtime no longer works with. Update `pakshi` in the site, build it again and deploy.";
  return null;
}
