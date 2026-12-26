import { useEffect, useEffectEvent } from "react";

/** Waits until typing pauses. A change to the saved value cancels a pending search. */
export function useSettledChange(text: string, value: string, onChange: (text: string) => void) {
  const send = useEffectEvent(onChange);
  useEffect(() => {
    if (text === value) return;
    const timer = setTimeout(() => send(text), 250);
    return () => clearTimeout(timer);
  }, [text, value]);
}
