import { useEffect, useState, type ReactNode } from "react";

/** Longer than somebody holds a button down. */
const pressTime = 200;

/**
 * What a control says when it holds something that it can't turn into a value, such as "31/02". The
 * value of the form doesn't have it, so a form doesn't send while this stands in it.
 */
export function Unreadable({ children }: { children: ReactNode }) {
  // It comes when somebody leaves the field, often by a press on a button below it. Without the
  // wait, the text would push that button away from under the pointer.
  const [isShown, setIsShown] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setIsShown(true), pressTime);
    return () => clearTimeout(timer);
  }, []);
  return (
    <p role="alert" data-unreadable hidden={!isShown} className="text-destructive text-xs">
      {children}
    </p>
  );
}

/** The first control in a form that can't read what it holds. */
export const findUnreadable = (form: HTMLFormElement | null) =>
  form
    ?.querySelector("[data-unreadable]")
    ?.closest("[data-slot=field]")
    ?.querySelector<HTMLElement>("[aria-invalid=true], input");
