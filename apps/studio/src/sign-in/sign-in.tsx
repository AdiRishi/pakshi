import { Button, Dialog, StepForm, TextField, useForm } from "@repo/ui";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { api, meQuery, type Me } from "../api.ts";
import { useWords } from "../i18n/words.ts";
import { Credentials } from "./credentials.tsx";
import { SignInFrame } from "./frame.tsx";
import { words } from "./words.ts";

export function SignIn() {
  const text = useWords(words);
  const client = useQueryClient();
  const [hasForgotten, setHasForgotten] = useState(false);
  if (hasForgotten) {
    return (
      <SignInFrame title={text.forgotTitle} why={text.forgotWhy}>
        <ForgotForm />
        <Button variant="quiet" label={text.back} onAction={() => setHasForgotten(false)} />
      </SignInFrame>
    );
  }
  return (
    <SignInFrame title={text.signIn}>
      <Credentials onSignedIn={() => client.invalidateQueries({ queryKey: meQuery.queryKey })} />
      <Button variant="quiet" label={text.forgot} onAction={() => setHasForgotten(true)} />
    </SignInFrame>
  );
}

function ForgotForm() {
  const text = useWords(words);
  const [isSent, setIsSent] = useState(false);
  const form = useForm({
    saved: { email: "" },
    required: ["email"],
    save: async ({ email }) => {
      await api.signIn("sign_in.forgot_password", { email });
      setIsSent(true);
    },
  });
  if (isSent) return <output className="block text-pretty">{text.linkSent}</output>;
  return (
    <StepForm form={form} submit={text.sendLink} takesFocus>
      <TextField type="email" label={text.email} autoComplete="username" {...form.field("email")} />
    </StepForm>
  );
}

/** Covers Studio without unmounting it, so that a session that ends never loses unsaved work. */
export function SignInAgain({ member }: { member: Me }) {
  const text = useWords(words);
  const client = useQueryClient();
  const [hasForgotten, setHasForgotten] = useState(false);

  async function goOn() {
    const now = await client.query({ ...meQuery, staleTime: 0 });
    if (now?.id === member.id) await client.invalidateQueries();
    // Somebody else must not see what the other person had open.
    else location.reload();
  }

  return (
    <Dialog
      isOpen
      canClose={false}
      onOpenChange={() => {}}
      title={hasForgotten ? text.forgotTitle : text.again}
      description={hasForgotten ? text.forgotWhy : text.againWhy}
    >
      {hasForgotten ? (
        <>
          <ForgotForm />
          <Button variant="quiet" label={text.back} onAction={() => setHasForgotten(false)} />
        </>
      ) : (
        <>
          <Credentials email={member.email} onSignedIn={goOn} />
          <Button variant="quiet" label={text.forgot} onAction={() => setHasForgotten(true)} />
        </>
      )}
    </Dialog>
  );
}
