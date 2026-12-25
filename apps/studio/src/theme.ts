import * as z from "zod/mini";

export const Theme = z.enum(["system", "light", "dark"]);
export type Theme = z.infer<typeof Theme>;

const storageKey = "pakshi.studio.theme";

export const readTheme = (): Theme =>
  Theme.safeParse(localStorage.getItem(storageKey)).data ?? "system";

/** `styles.css` has both values of each colour, and this says which ones to use. */
export function applyTheme(theme: Theme) {
  localStorage.setItem(storageKey, theme);
  document.documentElement.dataset.theme = theme;
}
