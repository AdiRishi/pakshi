import { Link } from "@tanstack/react-router";

import { useWords } from "../i18n/words.ts";
import { words } from "./words.ts";

export function useBackToSettings() {
  const { title } = useWords(words);
  return { label: title, link: <Link to="/settings" /> };
}
