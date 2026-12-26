/** For a list, where one word has to do. The first that is true counts. */
export const siteStates = [
  "deleted",
  "offline",
  "working",
  "refused",
  "trouble",
  "online",
  "new",
] as const;
export type SiteState = (typeof siteStates)[number];

/** Those that somebody can ask the list for. */
export const askedStates = ["online", "new", "offline", "deleted"] as const;
export type AskedState = (typeof askedStates)[number];
