import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { api, meQuery, type Me } from "../api.ts";
import { Dialog } from "../components/dialog.tsx";
import { TextField } from "../components/field.tsx";
import { useExplain } from "../errors.ts";
import { Credentials } from "./credentials.tsx";
import { SignInForm } from "./form.tsx";
import { SignInFrame } from "./frame.tsx";

export function SignIn() {
  const { t } = useTranslation();
  const client = useQueryClient();
  const [forgot, setForgot] = useState(false);
  const toggle = (
    <button
      type="button"
      onClick={() => setForgot(!forgot)}
      className="text-muted hover:text-ink mt-6 underline underline-offset-4"
    >
      {t(forgot ? "signIn.back" : "signIn.forgot")}
    </button>
  );
  return forgot ? (
    <SignInFrame title={t("signIn.forgotTitle")} help={t("signIn.forgotHelp")}>
      <ForgotForm />
      {toggle}
    </SignInFrame>
  ) : (
    <SignInFrame title={t("signIn.title")}>
      <Credentials onSignedIn={() => client.invalidateQueries({ queryKey: meQuery.queryKey })} />
      {toggle}
    </SignInFrame>
  );
}

function ForgotForm() {
  const { t } = useTranslation();
  const explain = useExplain();
  const [email, setEmail] = useState("");
  const [tried, setTried] = useState(false);
  const send = useMutation({
    mutationFn: () => api.signIn("sign_in.forgot_password", { email }),
  });
  if (send.isSuccess) return <output className="mt-6 block text-pretty">{t("signIn.sent")}</output>;
  return (
    <SignInForm
      action={t("signIn.send")}
      sending={send}
      explain={explain}
      onSubmit={() => {
        setTried(true);
        if (email.trim()) send.mutate();
      }}
    >
      <TextField
        label={t("signIn.email")}
        type="email"
        autoComplete="username"
        value={email}
        onChange={({ target }) => setEmail(target.value)}
        error={tried && !email.trim() ? t("signIn.emailMissing") : undefined}
      />
    </SignInForm>
  );
}

/** Covers Studio without unmounting it, so that a session that ends never loses unsaved work. */
export function SignInAgain({ member }: { member: Me }) {
  const { t } = useTranslation();
  const client = useQueryClient();

  async function goOn() {
    const now = await client.query({ ...meQuery, staleTime: 0 });
    if (now?.id === member.id) await client.invalidateQueries();
    // Somebody else must not see what the other person had open.
    else location.reload();
  }

  return (
    <Dialog
      open
      modal="alert"
      onClose={() => {}}
      title={t("signIn.againTitle")}
      description={t("signIn.againHelp")}
    >
      <Credentials email={member.email} onSignedIn={goOn} />
    </Dialog>
  );
}
