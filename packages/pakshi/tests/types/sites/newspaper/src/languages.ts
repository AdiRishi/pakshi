export const languages = ["en", "fr", "mfe"] as const;
export type Language = (typeof languages)[number];
