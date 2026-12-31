import { Button, Disclosure, PasswordField, StepForm, TextField, useForm } from "@repo/ui";
import { useState } from "react";

import { api } from "../api.ts";
import { useWords } from "../i18n/words.ts";
import { words } from "./words.ts";

interface CredentialsProps {
  email?: string;
  onSignedIn: () => void | Promise<void>;
}

/** Email and password, and then the code for whoever has an authenticator app. */
export function Credentials({ email = "", onSignedIn }: CredentialsProps) {
  const text = useWords(words);
  const [needsCode, setNeedsCode] = useState(false);
  const form = useForm({
    saved: { email, password: "" },
    required: ["email", "password"],
    save: async (values) => {
      const answer = await api.signIn("sign_in.start", values);
      if (answer.needsCode) setNeedsCode(true);
      else await onSignedIn();
    },
  });
  if (needsCode)
    return <CodeForm onSignedIn={onSignedIn} onStartAgain={() => setNeedsCode(false)} />;
  return (
    <StepForm form={form} submit={text.signIn}>
      <TextField type="email" label={text.email} autoComplete="username" {...form.field("email")} />
      <PasswordField
        label={text.password}
        autoComplete="current-password"
        {...form.field("password")}
      />
    </StepForm>
  );
}

interface CodeFormProps {
  onSignedIn: () => void | Promise<void>;
  onStartAgain: () => void;
}

export function CodeForm({ onSignedIn, onStartAgain }: CodeFormProps) {
  const text = useWords(words);
  const [showHelp, setShowHelp] = useState(false);
  const form = useForm({
    saved: { code: "" },
    required: ["code"],
    save: async ({ code }) => {
      await api.signIn("sign_in.finish", { code });
      await onSignedIn();
    },
  });
  return (
    <>
      <StepForm form={form} submit={text.signIn} takesFocus>
        <TextField
          label={text.code}
          hint={text.codeHint}
          autoComplete="one-time-code"
          {...form.field("code")}
        />
      </StepForm>
      <Disclosure title={text.lostPhone} isOpen={showHelp} onOpenChange={setShowHelp}>
        <p className="text-pretty">{text.recover}</p>
        <p className="mt-2 text-pretty">{text.lastCode}</p>
      </Disclosure>
      <Button variant="quiet" label={text.startAgain} onAction={onStartAgain} />
    </>
  );
}
