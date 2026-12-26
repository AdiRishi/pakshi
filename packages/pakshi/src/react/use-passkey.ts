import { useRouter } from "@tanstack/react-router";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";

import { moveOn } from "../page/move-on.ts";
import {
  addPasskey,
  hasPasskeys,
  offerPasskey,
  type Outcome,
  signInWithPasskey,
} from "../page/passkey.ts";
import { rememberPlace } from "./keep-place.ts";

interface Trying {
  /** Whether this browser knows passkeys. False without JavaScript, so show the button only then. */
  readonly isPossible: boolean;
  readonly pending: boolean;
  /** Why it didn't work, in the visitor's language. `null` if they only changed their mind. */
  readonly problem: string | null;
}

export interface UsedPasskey extends Trying {
  /** Asks for a passkey, signs the visitor in and goes to `returnTo`. Call it from a button. */
  readonly signIn: () => Promise<void>;
}

export interface UsedNewPasskey extends Trying {
  /**
   * Makes a passkey on this phone or computer. Call it from a button: whoever signed in more than ten
   * minutes ago is signed out by it, signs in once more, and comes back to this page.
   */
  readonly add: () => Promise<void>;
  /** They have just added one here. */
  readonly isDone: boolean;
}

const never = () => () => undefined;
const usePossible = () => useSyncExternalStore(never, hasPasskeys, () => false);

/**
 * Signs in with a passkey: a fingerprint, a face or the PIN of the phone. While the page is open, the
 * browser also offers one in the field for the address, if that has `webauthn` in its `autoComplete`.
 * It belongs on the sign-in page and not into a header, because it asks the server on every page that has
 * it.
 */
export function usePasskey({ returnTo }: { readonly returnTo: string }): UsedPasskey {
  const router = useRouter();
  const isPossible = usePossible();
  const [pending, setPending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  /** A browser asks for one passkey at a time, so the field stops offering while the button asks. */
  const offering = useRef<{ readonly stop: () => void; readonly ended: Promise<void> } | null>(
    null,
  );

  const finish = useCallback(
    async (outcome: Outcome) => {
      if ("problem" in outcome) setProblem(outcome.problem);
      if ("to" in outcome) await moveOn(router, outcome.to);
    },
    [router],
  );
  const offer = useCallback(() => {
    const controller = new AbortController();
    const stop = () => controller.abort();
    const waitForOne = async () => {
      const outcome = await offerPasskey(returnTo, controller.signal);
      if (outcome) await finish(outcome);
    };
    offering.current = { stop, ended: waitForOne().catch(console.error) };
    return stop;
  }, [finish, returnTo]);
  useEffect(() => (isPossible ? offer() : undefined), [isPossible, offer]);

  const signIn = useCallback(async () => {
    const goBack = rememberPlace(document.activeElement);
    setPending(true);
    try {
      offering.current?.stop();
      await offering.current?.ended;
      const outcome = await signInWithPasskey(returnTo);
      await finish(outcome);
      if ("problem" in outcome) offer();
    } finally {
      setPending(false);
      goBack();
    }
  }, [finish, offer, returnTo]);
  return { isPossible, pending, problem, signIn };
}

/** Adds a passkey to the account of the visitor, for a page about their account. */
export function useNewPasskey(): UsedNewPasskey {
  const router = useRouter();
  const isPossible = usePossible();
  const [pending, setPending] = useState(false);
  const [outcome, setOutcome] = useState<Outcome | null>(null);

  const add = useCallback(async () => {
    const goBack = rememberPlace(document.activeElement);
    setPending(true);
    try {
      const came = await addPasskey(location.pathname + location.search);
      await moveOn(router, "to" in came ? came.to : null);
      setOutcome(came);
    } finally {
      setPending(false);
      goBack();
    }
  }, [router]);
  return {
    isPossible,
    pending,
    problem: outcome && "problem" in outcome ? outcome.problem : null,
    isDone: outcome !== null && "isAdded" in outcome,
    add,
  };
}
