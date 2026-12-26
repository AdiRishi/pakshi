import { useState, useSyncExternalStore } from "react";

import { usePlace } from "./use-place.ts";

const key = "pakshi.statistics";
type Choice = "yes" | "no";

/** While storage is blocked, an answer lasts only in this tab. */
let inMemory: Choice | undefined;

function readChoice() {
  if (inMemory) return inMemory;
  try {
    const value = localStorage.getItem(key);
    return value === "yes" || value === "no" ? value : null;
  } catch {
    return null;
  }
}

function subscribe(update: () => void) {
  const changed = (event: StorageEvent) => {
    if (event.key !== null && event.key !== key) return;
    if (event.oldValue === "yes" && readChoice() !== "yes") location.reload();
    update();
  };
  window.addEventListener("storage", changed);
  return () => window.removeEventListener("storage", changed);
}

const never = () => () => {};
const unknown = () => undefined;

/**
 * Ask once in the footer about outside statistics. The server never sees this browser's answer.
 * A video or map gets permission only for this instance, until it leaves the page.
 */
export function useConsent(purpose: "statistics" | "media") {
  const { language } = usePlace();
  const stats = purpose === "statistics";
  const choice = useSyncExternalStore(
    stats ? subscribe : never,
    stats ? readChoice : unknown,
    unknown,
  );
  const [open, setAsking] = useState<boolean>();
  const [loaded, setLoaded] = useState(false);

  function choose(answer: Choice) {
    if (!stats) return setLoaded(answer === "yes");
    try {
      localStorage.setItem(key, answer);
      inMemory = undefined;
    } catch {
      inMemory = answer;
    }
    setAsking(false);
    // Removing a script tag doesn't stop the code it started.
    if (choice === "yes" && answer === "no") location.reload();
  }

  return {
    language,
    allowed: stats ? choice === "yes" : loaded,
    asking: open ?? choice === null,
    setAsking,
    choose,
  };
}
