import { useCallback, useRef } from "react";

/**
 * Tells a form that somebody sends by a press on its button from one that they send with Enter. The
 * browser does that for Enter in a field, and also on a choice. `watch` is the `ref` of the form.
 */
export function useEnter() {
  const isHeld = useRef(false);
  const watch = useCallback((form: HTMLFormElement | null) => {
    if (!form) return undefined;
    const ends = new AbortController();
    const release = () => {
      isHeld.current = false;
    };
    const press = (event: KeyboardEvent) => {
      const { key, target, repeat } = event;
      const isOnButton = target instanceof HTMLButtonElement && target.type === "submit";
      isHeld.current = key === "Enter" && !isOnButton;
      // Whoever still holds it down since a field hasn't pressed the button yet.
      if (key === "Enter" && isOnButton && repeat) event.preventDefault();
    };
    form.addEventListener("keydown", press, { signal: ends.signal });
    form.addEventListener("keyup", release, { signal: ends.signal });
    form.addEventListener("pointerdown", release, { signal: ends.signal });
    return () => ends.abort();
  }, []);
  /** Leads to the button, and says whether it did, for a form that moves money, sends or deletes. */
  const leadsToButton = ({ submitter }: SubmitEvent) => {
    if (!isHeld.current || !(submitter instanceof HTMLElement)) return false;
    submitter.focus();
    return true;
  };
  return { watch, leadsToButton };
}
