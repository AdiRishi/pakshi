import { StaffRefusal } from "@repo/staff-client";
import {
  CheckField,
  Notice,
  PasswordField,
  StepForm,
  TextField,
  TextLink,
  useForm,
  useUi,
} from "@repo/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useState, type ComponentProps } from "react";

import { api, meQuery } from "../api.ts";
import { useWords } from "../i18n/words.ts";
import { ConnectAuthenticator, ScanSecret } from "../me/authenticator.tsx";
import { CodeForm, Credentials } from "./credentials.tsx";
import { SignInFrame } from "./frame.tsx";
import { tokenInAddress } from "./link.ts";
import { isLongEnough } from "./password.ts";
import { words } from "./words.ts";

/** Goes to the first page without the link, so that Back doesn't open it again. */
function useEnter() {
  const client = useQueryClient();
  const navigate = useNavigate();
  return async (home = false) => {
    client.removeQueries({ predicate: ({ queryKey }) => queryKey[0] !== meQuery.queryKey[0] });
    await client.query({ ...meQuery, staleTime: 0 });
    await navigate({ to: "/", replace: true, search: home ? { home: true } : {} });
  };
}

const Start = ({ children, ...props }: ComponentProps<"a">) => (
  <a href="/studio/" {...props}>
    {children}
  </a>
);

function LinkOver({ error }: { error: Error }) {
  const text = useWords(words);
  const { explain } = useUi();
  const isOver = error instanceof StaffRefusal && error.code === "not_found";
  return (
    <SignInFrame
      title={isOver ? text.linkOver : text.notLoaded}
      why={isOver ? text.linkOverWhy : explain(error)}
    >
      <p>
        <TextLink link={<Start />}>{text.toSignIn}</TextLink>
      </p>
    </SignInFrame>
  );
}

export function AcceptInvitation() {
  const text = useWords(words);
  const enter = useEnter();
  const [token] = useState(tokenInAddress);
  const invitation = useQuery({
    queryKey: ["invitation", token],
    queryFn: () => api.signIn("sign_in.read_invitation", { token }),
    staleTime: Infinity,
  });
  const form = useForm({
    saved: { name: "", password: "", getsEmails: true },
    required: ["name", "password"],
    check: ({ password }) => (isLongEnough(password) ? {} : { password: text.passwordHint }),
    save: async (values) => {
      await api.signIn("sign_in.accept_invitation", { token, ...values });
      await enter(Boolean(invitation.data?.setup));
    },
  });
  if (invitation.error) return <LinkOver error={invitation.error} />;
  if (!invitation.data) return null;
  const { email, role, setup } = invitation.data;
  return (
    <SignInFrame title={text.welcome} why={text.yourRole(role.label)}>
      {setup && !setup.sendsEmails && <Notice tone="waiting">{text.noResetEmail}</Notice>}
      <StepForm form={form} submit={text.join}>
        <Username email={email} />
        <TextField label={text.name} autoComplete="name" {...form.field("name")} />
        <PasswordField
          label={text.choosePassword}
          hint={text.passwordHint}
          autoComplete="new-password"
          {...form.field("password")}
        />
        <CheckField
          label={text.getsEmails}
          hint={text.getsEmailsHint}
          {...form.field("getsEmails")}
        />
      </StepForm>
    </SignInFrame>
  );
}

type Enrollment = { address: string; recoveryCodes: readonly string[]; enrollment: string };

export function AcceptSuccession() {
  const text = useWords(words);
  const [token] = useState(tokenInAddress);
  const [prepared, setPrepared] = useState<Enrollment>();
  const [signedIn, setSignedIn] = useState(false);
  const [connect, setConnect] = useState(false);
  const [accepted, setAccepted] = useState(false);
  const invitation = useQuery({
    queryKey: ["succession", token],
    queryFn: () => api.signIn("sign_in.read_succession", { token }),
    staleTime: Infinity,
  });
  const join = useForm({
    saved: { name: "", password: "" },
    required: ["name", "password"],
    check: ({ password }) => (isLongEnough(password) ? {} : { password: text.passwordHint }),
    save: async (values) => {
      setPrepared(await api.signIn("sign_in.prepare_successor", { token, ...values }));
    },
  });
  const accept = useForm({
    saved: { consent: false },
    required: ["consent"],
    save: async () => {
      await api.signIn("sign_in.accept_succession", { token });
      setAccepted(true);
    },
  });
  if (accepted && !prepared)
    return (
      <SignInFrame title={text.accepted} why={text.afterAcceptance}>
        <TextLink link={<Start />}>{text.toSignIn}</TextLink>
      </SignInFrame>
    );
  if (invitation.error) return <LinkOver error={invitation.error} />;
  if (!invitation.data) return null;
  const { email, existing } = invitation.data;
  return (
    <SignInFrame title={text.succession} why={text.successor(email)}>
      {existing ? (
        signedIn ? (
          <StepForm form={accept} submit={text.accept}>
            <CheckField label={text.consent} {...accept.field("consent")} />
          </StepForm>
        ) : (
          <Credentials
            email={email}
            onSignedIn={async () => {
              const member = await api.call("staff.me", {});
              if (member.mustConnect) setConnect(true);
              else setSignedIn(true);
            }}
          />
        )
      ) : (
        <StepForm form={join} submit={text.enroll}>
          <Username email={email} />
          <TextField label={text.name} autoComplete="name" {...join.field("name")} />
          <PasswordField
            label={text.choosePassword}
            hint={text.passwordHint}
            autoComplete="new-password"
            {...join.field("password")}
          />
        </StepForm>
      )}
      {connect && (
        <ConnectAuthenticator
          onClose={() => {
            setConnect(false);
            setSignedIn(true);
          }}
        />
      )}
      {prepared && (
        <ScanSecret
          secret={prepared}
          onClose={() => setPrepared(undefined)}
          onConfirm={async (code) => {
            await api.signIn("sign_in.confirm_successor", {
              token,
              enrollment: prepared.enrollment,
              code,
            });
            setAccepted(true);
          }}
        />
      )}
    </SignInFrame>
  );
}

export function NewPassword() {
  const text = useWords(words);
  const enter = useEnter();
  const [token] = useState(tokenInAddress);
  const [needsCode, setNeedsCode] = useState(false);
  const link = useQuery({
    queryKey: ["password-link", token],
    queryFn: () => api.signIn("sign_in.read_password_link", { token }),
    staleTime: Infinity,
  });
  const form = useForm({
    saved: { password: "" },
    required: ["password"],
    check: ({ password }) => (isLongEnough(password) ? {} : { password: text.passwordHint }),
    save: async ({ password }) => {
      const answer = await api.signIn("sign_in.set_password", { token, password });
      if (answer.needsCode) setNeedsCode(true);
      else await enter();
    },
  });
  if (needsCode) {
    return (
      <SignInFrame title={text.yourCode} why={text.passwordSaved}>
        <CodeForm onSignedIn={enter} onStartAgain={() => location.assign("/studio/")} />
      </SignInFrame>
    );
  }
  if (link.error) return <LinkOver error={link.error} />;
  if (!link.data) return null;
  return (
    <SignInFrame title={text.newPassword} why={text.newPasswordWhy}>
      <StepForm form={form} submit={text.savePassword}>
        <Username email={link.data.email} />
        <PasswordField
          label={text.choosePassword}
          hint={text.passwordHint}
          autoComplete="new-password"
          {...form.field("password")}
        />
      </StepForm>
    </SignInFrame>
  );
}

/** A password manager keeps the new password under it. */
function Username({ email }: { email: string }) {
  const text = useWords(words);
  return (
    <TextField
      type="email"
      label={text.email}
      autoComplete="username"
      isReadOnly
      value={email}
      onChange={() => {}}
    />
  );
}
