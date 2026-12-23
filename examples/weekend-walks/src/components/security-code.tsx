import { useState } from "react";

import { accountMessages } from "../account-messages";
import { requestSecurityCode } from "../auth";
import type { Locale } from "../locale";
import { messages } from "../messages";
import { type Problem, TextButton, useAttempt } from "./account-fields";
import { AccountForm } from "./account-form";

interface SecurityCodeProps {
  purpose: Parameters<typeof requestSecurityCode>[0];
  locale: Locale;
  onSent: () => void;
  onSignedOut: () => void;
}

function useSecurityCode({ purpose, locale, onSent, onSignedOut }: SecurityCodeProps) {
  const { pending, problem, attempt } = useAttempt<"send">({ onSignedOut });
  return {
    pending: pending !== null,
    problem,
    send: () =>
      attempt(
        "send",
        { field: "security-code", invalid: "sendFailed", unavailable: "sendFailed" },
        async () => {
          await requestSecurityCode(purpose, locale);
          onSent();
        },
      ),
  };
}

function SendProblem({ problem, locale }: { problem: Problem | null; locale: Locale }) {
  return (
    problem && (
      <p role="alert" className="mt-2 font-medium text-red-800">
        {accountMessages[locale].problems[problem.message]}
      </p>
    )
  );
}

/** Asks before emailing the code that proves a change comes from the account's owner. */
export function RequestSecurityCode({
  onCancel,
  ...props
}: SecurityCodeProps & { onCancel: () => void }) {
  const { locale } = props;
  const { pending, problem, send } = useSecurityCode(props);
  return (
    <AccountForm
      onSubmit={send}
      onCancel={onCancel}
      pending={pending}
      submit={pending ? messages[locale].sending : messages[locale].sendCode}
      t={accountMessages[locale]}
    >
      <p className="mt-1">{accountMessages[locale].checkEmailHint}</p>
      <SendProblem problem={problem} locale={locale} />
    </AccountForm>
  );
}

export function ResendSecurityCode({ busy, ...props }: SecurityCodeProps & { busy: boolean }) {
  const { locale } = props;
  const t = messages[locale];
  const [resent, setResent] = useState(false);
  const { pending, problem, send } = useSecurityCode({
    ...props,
    onSent: () => {
      setResent(true);
      props.onSent();
    },
  });
  return (
    <>
      <TextButton
        pending={pending || busy}
        onClick={() => {
          setResent(false);
          send();
        }}
      >
        {pending ? t.sending : t.sendNewCode}
      </TextButton>
      <output className="block">{resent && t.newCodeSent}</output>
      <SendProblem problem={problem} locale={locale} />
    </>
  );
}
