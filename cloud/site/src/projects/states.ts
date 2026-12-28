/** For a list, where one word has to do. The first that is true counts. */
export const siteStates = [
  "deleted",
  /** Nobody can deploy it, and visitors never had a release. */
  "paused",
  "offline",
  "working",
  "refused",
  "trouble",
  "online",
  "new",
] as const;
export type SiteState = (typeof siteStates)[number];

/** Those that somebody can ask the list for. */
export const askedStates = ["online", "new", "paused", "offline", "deleted"] as const;
export type AskedState = (typeof askedStates)[number];
