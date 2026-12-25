import { useState, type FocusEvent } from "react";

/** Whether somebody has left a field that has several controls. Going from one to the next isn't it. */
export function useHasLeft() {
  const [hasLeft, setHasLeft] = useState(false);
  return {
    hasLeft,
    onBlur: ({ currentTarget, relatedTarget }: FocusEvent) => {
      if (!currentTarget.contains(relatedTarget)) setHasLeft(true);
    },
  };
}
