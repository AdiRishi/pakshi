import { useSettledChange } from "@repo/ui";
import { useState } from "react";

/** Waits until typing pauses, so that a search doesn't run for every letter. */
export function useSettled(text: string) {
  const [settled, setSettled] = useState(text);
  useSettledChange(text, settled, setSettled);
  return settled;
}
