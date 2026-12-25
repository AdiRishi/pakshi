import type { UseMutationResult } from "@tanstack/react-query";
import { useRef, type ReactNode, type SubmitEvent } from "react";
import { flushSync } from "react-dom";

import { Button } from "../components/button.tsx";
import { focusProblem } from "../components/dialog.tsx";
import { Alert } from "../components/states.tsx";

interface SignInFormProps {
  action: string;
  sending: Pick<UseMutationResult<unknown, Error, never>, "isPending" | "error">;
  explain: (error: Error) => string;
  onSubmit: () => void;
  children: ReactNode;
}

export function SignInForm({ action, sending, explain, onSubmit, children }: SignInFormProps) {
  const form = useRef<HTMLFormElement>(null);
  function submit(event: SubmitEvent) {
    event.preventDefault();
    if (sending.isPending) return;
    flushSync(onSubmit);
    focusProblem(form.current);
  }
  return (
    <form ref={form} noValidate onSubmit={submit} className="mt-6 grid grid-cols-1 gap-5">
      {sending.error && <Alert>{explain(sending.error)}</Alert>}
      {children}
      <Button type="submit" variant="primary" pending={sending.isPending}>
        {action}
      </Button>
    </form>
  );
}
