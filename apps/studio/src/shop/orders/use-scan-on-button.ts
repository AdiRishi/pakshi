import { useEffect, useEffectEvent, useRef } from "react";

/**
 * Hears of a character that is typed on the button of a form that sends. A scanner does that when somebody
 * scans once more, and the Enter at the end of it would press the button. The character goes to whatever
 * has the focus then. It gives the `ref` of what is around the form.
 */
export function useScanOnButton(onScan: (around: HTMLElement) => void) {
  const hear = useEffectEvent(onScan);
  const element = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const around = element.current;
    if (!around) return undefined;
    const press = ({ key, target, ctrlKey, metaKey, altKey }: KeyboardEvent) => {
      // Space presses a button, and nothing longer than one is a character.
      if (key.length !== 1 || key === " " || ctrlKey || metaKey || altKey) return;
      if (target instanceof HTMLButtonElement && target.type === "submit") hear(around);
    };
    around.addEventListener("keydown", press);
    return () => around.removeEventListener("keydown", press);
  }, []);
  return element;
}
