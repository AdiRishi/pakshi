import { useMutation, useQuery } from "@tanstack/react-query";
import { useState, type SubmitEvent } from "react";
import { useTranslation } from "react-i18next";

import { accountsQuery, api, describeError } from "../api.ts";
import { Button } from "../components/button.tsx";
import { TextField } from "../components/field.tsx";
import { Alert } from "../components/states.tsx";
import { Language } from "../i18n/index.ts";

/** Sends a reset link where the site can, and says whom to ask where it can't. */
export function Forgot({ email: known = "" }: { email?: string | undefined }) {
  const { t } = useTranslation();
  const accounts = useQuery(accountsQuery);
  const [open, setOpen] = useState(false);
  if (!accounts.data) return null;
  const { host, recovery } = accounts.data;
  if (!recovery)
    return (
      <p className="text-muted mt-6 text-pretty">
        {t(host === "cloud" ? "auth.forgotCloud" : "auth.forgotSite")}
      </p>
    );
  if (open) return <LinkRequest email={known} />;
  return (
    <button
      type="button"
      onClick={() => setOpen(true)}
      className="text-muted decoration-control hover:text-ink mt-6 underline underline-offset-4"
    >
      {t("auth.forgot")}
    </button>
  );
}

/** The button that opened the form is gone, and the focus with it. */
const focusFirst = (form: HTMLFormElement | null) => form?.querySelector("input")?.focus();

function LinkRequest({ email: known }: { email: string }) {
  const { t, i18n } = useTranslation();
  const [email, setEmail] = useState(known);
  const [submitted, setSubmitted] = useState(false);
  const request = useMutation({
    mutationFn: (address: string) =>
      api.requestPasswordReset({ email: address, locale: Language.parse(i18n.language) }),
    meta: { signIn: true },
  });

  function submit(event: SubmitEvent) {
    event.preventDefault();
    setSubmitted(true);
    if (email.trim()) request.mutate(email.trim());
  }

  if (request.isSuccess)
    return <output className="text-mint-ink mt-6 block text-pretty">{t("auth.linkSent")}</output>;
  return (
    <form
      ref={focusFirst}
      noValidate
      onSubmit={submit}
      className="border-line mt-6 grid gap-5 border-t pt-6"
    >
      {request.isError && <Alert>{describeError(t, request.error)}</Alert>}
      <TextField
        label={t("auth.linkEmail")}
        type="email"
        autoComplete="username"
        value={email}
        onChange={(event) => setEmail(event.target.value)}
        error={submitted && !email.trim() ? t("auth.emailRequired") : undefined}
      />
      <Button type="submit" pending={request.isPending}>
        {t("auth.sendLink")}
      </Button>
    </form>
  );
}
