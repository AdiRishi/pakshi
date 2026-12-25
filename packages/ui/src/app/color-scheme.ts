import { createColorScheme, createLocalStorage } from "@ui-sdk/core";
import { usePreference } from "@ui-sdk/react/preferences";

export const colorScheme = createColorScheme({
  storage: createLocalStorage("color-scheme"),
  global: true,
});

/** What the reader chose, what that shows now, and how to choose. */
export function useColorScheme() {
  const { value, resolved } = usePreference(colorScheme);
  return { value, resolved, set: colorScheme.set };
}
