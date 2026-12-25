import { StaffRefusal } from "@repo/staff-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { api, meQuery } from "../api.ts";
import { Checkbox } from "../components/checkbox.tsx";
import { PasswordField, shortestPassword, TextField } from "../components/field.tsx";
import { useExplain } from "../errors.ts";
import { CodeForm } from "./credentials.tsx";
import { SignInForm } from "./form.tsx";
import { SignInFrame } from "./frame.tsx";
import { tokenInAddress } from "./link.ts";

/** Goes to the first page without the link, so that Back doesn't open it again. */
function useEnter() {
  const client = useQueryClient();
  const navigate = useNavigate();
  return async () => {
    client.removeQueries({ predicate: ({ queryKey }) => queryKey[0] !== meQuery.queryKey[0] });
    await client.query({ ...meQuery, staleTime: 0 });
    await navigate({ to: "/", replace: true });
  };
}

function LinkOver({ error }: { error: Error }) {
  const { t } = useTranslation();
  const explain = useExplain();
  const isOver = error instanceof StaffRefusal && error.code === "not_found";
  return (
    <SignInFrame
      title={t(isOver ? "signIn.linkOver" : "error.load")}
      help={isOver ? t("signIn.linkOverHelp") : explain(error)}
    >
      <a href="/studio/" className="mt-6 inline-block underline underline-offset-4">
        {t("signIn.toSignIn")}
      </a>
    </SignInFrame>
  );
}

export function AcceptInvitation() {
  const { t } = useTranslation();
  const explain = useExplain();
  const enter = useEnter();
  const [token] = useState(tokenInAddress);
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [getsEmails, setGetsEmails] = useState(true);
  const [tried, setTried] = useState(false);
  const invitation = useQuery({
    queryKey: ["invitation", token],
    queryFn: () => api.signIn("sign_in.read_invitation", { token }),
    staleTime: Infinity,
  });
  const accept = useMutation({
    mutationFn: async () => {
      await api.signIn("sign_in.accept_invitation", { token, name, password, getsEmails });
      await enter();
    },
  });

  if (invitation.error) return <LinkOver error={invitation.error} />;
  if (!invitation.data) return null;
  const { site, email, role } = invitation.data;
  return (
    <SignInFrame title={t("signIn.welcome", { site })} help={t(`roles.${role}.invited`)}>
      <SignInForm
        action={t("signIn.join")}
        sending={accept}
        explain={explain}
        onSubmit={() => {
          setTried(true);
          if (name.trim() && password.length >= shortestPassword) accept.mutate();
        }}
      >
        <TextField
          label={t("signIn.email")}
          type="email"
          autoComplete="username"
          value={email}
          readOnly
        />
        <TextField
          label={t("signIn.name")}
          autoComplete="name"
          value={name}
          onChange={({ target }) => setName(target.value)}
          error={tried && !name.trim() ? t("signIn.nameMissing") : undefined}
        />
        <PasswordField
          label={t("signIn.choosePassword")}
          autoComplete="new-password"
          help={t("signIn.passwordRule")}
          value={password}
          onChange={({ target }) => setPassword(target.value)}
          error={tried && password.length < shortestPassword ? t("signIn.passwordRule") : undefined}
        />
        <Checkbox
          label={t("me.getsEmails")}
          help={t("me.getsEmailsHelp")}
          checked={getsEmails}
          onChange={setGetsEmails}
        />
      </SignInForm>
    </SignInFrame>
  );
}

export function NewPassword() {
  const { t } = useTranslation();
  const explain = useExplain();
  const enter = useEnter();
  const [token] = useState(tokenInAddress);
  const [password, setPassword] = useState("");
  const [tried, setTried] = useState(false);
  const [needsCode, setNeedsCode] = useState(false);
  const link = useQuery({
    queryKey: ["password-link", token],
    queryFn: () => api.signIn("sign_in.read_password_link", { token }),
    staleTime: Infinity,
  });
  const save = useMutation({
    mutationFn: async () => {
      const answer = await api.signIn("sign_in.set_password", { token, password });
      if (answer.needsCode) setNeedsCode(true);
      else await enter();
    },
  });

  if (needsCode)
    return (
      <SignInFrame title={t("signIn.codeTitle")} help={t("signIn.passwordSaved")}>
        <CodeForm
          onSignedIn={enter}
          onStartAgain={() => {
            location.href = "/studio/";
          }}
        />
      </SignInFrame>
    );
  if (link.error) return <LinkOver error={link.error} />;
  if (!link.data) return null;
  return (
    <SignInFrame title={t("signIn.newPasswordTitle")} help={t("signIn.newPasswordHelp")}>
      <SignInForm
        action={t("signIn.savePassword")}
        sending={save}
        explain={explain}
        onSubmit={() => {
          setTried(true);
          if (password.length >= shortestPassword) save.mutate();
        }}
      >
        <TextField
          label={t("signIn.email")}
          type="email"
          autoComplete="username"
          value={link.data.email}
          readOnly
        />
        <PasswordField
          label={t("signIn.choosePassword")}
          autoComplete="new-password"
          help={t("signIn.passwordRule")}
          value={password}
          onChange={({ target }) => setPassword(target.value)}
          error={tried && password.length < shortestPassword ? t("signIn.passwordRule") : undefined}
        />
      </SignInForm>
    </SignInFrame>
  );
}
