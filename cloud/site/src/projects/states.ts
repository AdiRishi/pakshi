/** What visitors get, whatever somebody tried last. */
export const siteStates = [
  "online",
  "new",
  /** Nobody can deploy it, and visitors never had a release. */
  "paused",
  "offline",
  "deleted",
] as const;
export type SiteState = (typeof siteStates)[number];

/** How the last change of what visitors get is going, unless it is done. */
export type Attempt = "working" | "refused" | "trouble";

/** What the change that runs now is for. Only the first two bring visitors another build. */
export type Change = "launch" | "release" | "restore" | "pause" | "offline" | "delete" | "other";
