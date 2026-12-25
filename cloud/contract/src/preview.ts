/** The command says it before it builds the site, and the platform whenever it is asked. */
export const nothingToPreview = (project: string) =>
  `${project} isn't online, so a preview has nothing to show. Deploy it first.`;
