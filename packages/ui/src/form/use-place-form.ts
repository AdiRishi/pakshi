import type { PlaceForm } from "@repo/addresses";
import { useEffect, useState } from "react";

import { useUi } from "../app/context.ts";
import { toError } from "../app/to-error.ts";
import { useLatest } from "../app/use-latest.ts";

/**
 * What an address needs in one country. Until another country has loaded, it is what the last one
 * needed, so that the fields don't vanish and come back.
 */
export function usePlaceForm(country: string) {
  const { read } = useLatest(useUi().loadPlaceForm);
  const [form, setForm] = useState<PlaceForm>();
  const [failure, setFailure] = useState<{ readonly country: string; readonly error: Error }>();
  const [tries, setTries] = useState(0);
  useEffect(() => {
    if (!country) return undefined;
    let isGone = false;
    read()(country).then(
      (loaded) => {
        if (!isGone) setForm(loaded);
      },
      (thrown) => {
        if (!isGone) setFailure({ country, error: toError(thrown) });
      },
    );
    return () => {
      isGone = true;
    };
  }, [country, read, tries]);
  return {
    form,
    /** Whether `form` is the one of this country. */
    isReady: form?.country === country,
    error: failure?.country === country && form?.country !== country ? failure.error : undefined,
    retry: () => setTries((now) => now + 1),
  };
}
