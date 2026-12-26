import { FieldError } from "@ui-sdk/react/field";
import { createContext, use, useEffect, useState, type ReactNode } from "react";

/** Longer than somebody holds a button down. */
const pressTime = 200;

interface UnreadableProps {
  /** Not while somebody is still typing. The form waits either way. */
  isShown?: boolean;
  children: ReactNode;
}

/** Whether somebody has tried to send the form around it. */
export const TriedContext = createContext(false);
/** Tells the form around it that a file is on its way, until the function that this returns runs. */
export const ReceivingContext = createContext<(() => () => void) | null>(null);
/** Whether one is on its way into the form around it, which then can't be sent yet. */
export const IsReceivingContext = createContext(false);
/** Tells the field around it that it has a mistake, until the function that this returns runs. */
export const MistakeContext = createContext<(() => () => void) | null>(null);

/**
 * What a control says when it holds something that it can't give to the form, such as "31/02". A form
 * doesn't send while this stands in it, and then shows it in any case.
 */
export function Unreadable({ isShown = true, children }: UnreadableProps) {
  // It comes when somebody leaves the field, often by a press on a button below it. Without the
  // wait, the text would push that button away from under the pointer.
  const [hasWaited, setHasWaited] = useState(false);
  useEffect(() => {
    if (!isShown) return undefined;
    const timer = setTimeout(() => setHasWaited(true), pressTime);
    return () => clearTimeout(timer);
  }, [isShown]);
  const hasTried = use(TriedContext);
  const isVisible = hasTried || (isShown && hasWaited);
  const mark = use(MistakeContext);
  useEffect(() => (isVisible ? mark?.() : undefined), [isVisible, mark]);
  return isVisible ? (
    <FieldError match data-unreadable>
      {children}
    </FieldError>
  ) : (
    <span data-unreadable hidden />
  );
}

/** The first control in a form that can't give what it holds. */
export const findUnreadable = (form: HTMLFormElement | null) =>
  form
    ?.querySelector("[data-unreadable]")
    ?.closest("[data-slot=field]")
    ?.querySelector<HTMLElement>("[aria-invalid=true], input, textarea");
