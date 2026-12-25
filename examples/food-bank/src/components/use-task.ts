import { useRouter } from "@tanstack/react-router";
import { useState, useTransition } from "react";

/**
 * Runs what a button does and loads the page's data again, so that the screen shows what is saved.
 * The task returns what is wrong, or nothing.
 */
export function useTask() {
  const router = useRouter();
  const [problem, setProblem] = useState<string>();
  const [busy, start] = useTransition();
  const run = (task: () => Promise<string | undefined>) =>
    start(async () => {
      try {
        setProblem(await task());
      } catch {
        setProblem("That wasn't saved. Check your connection and try again.");
      }
      await router.invalidate({ sync: true });
    });
  return { run, busy, problem };
}
