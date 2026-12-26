import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useEffect, useEffectEvent, useState } from "react";

import { letters, letterQuery, lettersQuery } from "./data.ts";
import type { LetterTexts } from "./pretended.ts";

/** Keeps a letter while somebody writes it, also when they put the phone away. */
export function useLetterDraft(id: string, texts: LetterTexts, isNew: boolean) {
  const client = useQueryClient();
  const navigate = useNavigate();
  // The form gives a new object each time that it is drawn.
  const now = JSON.stringify(texts);
  const [stored, setStored] = useState(now);
  const { mutateAsync, isPending, isError } = useMutation({
    mutationFn: (next: LetterTexts) => letters.call("letters.keep", { id, texts: next }),
    onSuccess: async (_, next) => {
      setStored(JSON.stringify(next));
      await Promise.all(
        [letterQuery(id), lettersQuery].map(({ queryKey }) =>
          client.invalidateQueries({ queryKey }),
        ),
      );
      if (isNew) await navigate({ to: "/letters/$id", params: { id }, search: {}, replace: true });
    },
    retry: true,
    retryDelay: 5000,
  });
  const isKept = stored === now;
  const keep = useEffectEvent(async () => {
    if (!isKept) await mutateAsync(texts);
  });
  useEffect(() => {
    const timer = setTimeout(() => {
      keep().catch(reportError);
    }, 600);
    return () => clearTimeout(timer);
  }, [now]);
  useEffect(() => {
    // A phone can throw a page away as soon as it is out of sight.
    const leave = () => {
      if (document.visibilityState === "hidden") keep().catch(reportError);
    };
    document.addEventListener("visibilitychange", leave);
    return () => {
      document.removeEventListener("visibilitychange", leave);
      keep().catch(reportError);
    };
  }, []);
  return { isKept, isSaving: isPending, isError, keep: () => mutateAsync(texts) };
}
