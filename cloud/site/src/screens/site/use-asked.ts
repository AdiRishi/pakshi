import { useEffect, useEffectEvent, useState } from "react";

/**
 * Asks the platform, which answers each project only so many times a minute. `useQuery` would ask with
 * every refresh of the page, and that comes every 1.5 seconds while the site changes.
 */
export function useAsked<Answer>(
  ask: () => Promise<Answer>,
  /** What the answer depends on. Something else asks again, and `null` asks nothing. */
  about: string | null,
  /** How often it asks again. Without it, only for something else. */
  seconds?: number,
) {
  const [found, setFound] = useState<{ readonly answer?: Answer; readonly error?: Error }>({});
  const read = useEffectEvent(ask);
  useEffect(() => {
    if (about === null) return;
    let isOver = false;
    const look = () => {
      read().then(
        (answer) => !isOver && setFound({ answer }),
        // What was there before stays, as on the rest of the page.
        (error: Error) => !isOver && setFound((before) => ({ ...before, error })),
      );
    };
    look();
    const timer =
      seconds !== undefined &&
      setInterval(() => {
        if (document.visibilityState === "visible") look();
      }, seconds * 1000);
    return () => {
      isOver = true;
      if (timer) clearInterval(timer);
    };
  }, [about, seconds]);
  return found;
}
