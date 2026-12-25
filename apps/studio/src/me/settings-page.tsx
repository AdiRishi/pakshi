import { StaffRefusal } from "@repo/staff-client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { api, meQuery } from "../api.ts";
import { Button } from "../components/button.tsx";
import { Checkbox } from "../components/checkbox.tsx";
import { Segments } from "../components/choices.tsx";
import { FormDialog } from "../components/dialog.tsx";
import { PasswordField, shortestPassword, TextField } from "../components/field.tsx";
import { Mark } from "../components/mark.tsx";
import { toasts } from "../components/toasts.tsx";
import { useExplain } from "../errors.ts";
import { Language, languages, setLanguage } from "../i18n/index.ts";
import { Page, Section } from "../layout/page.tsx";
import { useMe } from "../shell/me.ts";
import { applyTheme, readTheme, Theme } from "../theme.ts";
import { ConnectAuthenticator, DisconnectAuthenticator, RenewCodes } from "./authenticator.tsx";

type Open = "password" | "connect" | "disconnect" | "codes";

export function MySettingsPage() {
  const { t, i18n } = useTranslation();
  const me = useMe();
  const [open, setOpen] = useState<Open>();
  const [theme, setTheme] = useState(readTheme);
  const close = () => setOpen(undefined);
  const client = useQueryClient();
  const explain = useExplain();
  const chooseLanguage = useMutation({
    mutationFn: async (language: Language) => {
      await setLanguage(language);
      await api.call("staff.choose_language", { language });
      client.setQueryData(meQuery.queryKey, { ...me, language });
    },
    onError: (error) => toasts.add({ type: "error", title: explain(error) }),
  });

  return (
    <Page title={t("menu.me")} note={me.email} width="text">
      <Section title={t("me.you")}>
        <Profile />
      </Section>
      <Section title={t("me.appearance")}>
        <div className="grid gap-4">
          <Segments
            label={t("common.language")}
            value={Language.parse(i18n.language)}
            options={Language.options.map((value) => ({ value, label: languages[value] }))}
            onChange={(language) => chooseLanguage.mutate(language)}
          />
          <Segments
            label={t("me.theme")}
            value={theme}
            options={Theme.options.map((value) => ({ value, label: t(`me.themes.${value}`) }))}
            onChange={(next) => {
              setTheme(next);
              applyTheme(next);
            }}
          />
        </div>
      </Section>
      <Section title={t("me.signingIn")}>
        <div className="grid gap-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p>{t("signIn.password")}</p>
            <Button onClick={() => setOpen("password")}>{t("me.changePassword")}</Button>
          </div>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <p>{t("me.authenticator")}</p>
              <p className="text-muted max-w-[48ch] text-sm text-pretty">
                {t("me.authenticatorHelp")}
              </p>
              <p className="mt-2">
                <Mark tone={me.hasAuthenticator ? "good" : "off"}>
                  {t(me.hasAuthenticator ? "me.connected" : "me.notConnected")}
                </Mark>
              </p>
            </div>
            {me.hasAuthenticator ? (
              <div className="flex flex-wrap gap-2">
                <Button onClick={() => setOpen("codes")}>{t("me.newCodes")}</Button>
                <Button onClick={() => setOpen("disconnect")}>{t("me.disconnect")}</Button>
              </div>
            ) : (
              <Button onClick={() => setOpen("connect")}>{t("me.connect")}</Button>
            )}
          </div>
        </div>
      </Section>
      {open === "password" && <ChangePassword onClose={close} />}
      {open === "connect" && <ConnectAuthenticator onClose={close} />}
      {open === "disconnect" && <DisconnectAuthenticator onClose={close} />}
      {open === "codes" && <RenewCodes onClose={close} />}
    </Page>
  );
}

function Profile() {
  const { t } = useTranslation();
  const me = useMe();
  const client = useQueryClient();
  const explain = useExplain();
  const [name, setName] = useState(me.name);
  const [getsEmails, setGetsEmails] = useState(me.getsEmails);
  const save = useMutation({
    mutationFn: () => api.call("staff.save_settings", { name, getsEmails }),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: meQuery.queryKey });
      toasts.add({ title: t("common.saved") });
    },
  });
  const isChanged = name !== me.name || getsEmails !== me.getsEmails;
  return (
    <form
      noValidate
      className="grid max-w-md gap-5"
      onSubmit={(event) => {
        event.preventDefault();
        if (name.trim() && !save.isPending) save.mutate();
      }}
    >
      <TextField
        label={t("signIn.name")}
        autoComplete="name"
        value={name}
        onChange={({ target }) => setName(target.value)}
        error={
          name.trim() ? (save.error ? explain(save.error) : undefined) : t("signIn.nameMissing")
        }
      />
      <Checkbox
        label={t("me.getsEmails")}
        help={t("me.getsEmailsHelp")}
        checked={getsEmails}
        onChange={setGetsEmails}
      />
      <div>
        <Button type="submit" variant="primary" pending={save.isPending} disabled={!isChanged}>
          {t("common.save")}
        </Button>
      </div>
    </form>
  );
}

function ChangePassword({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const explain = useExplain();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [tried, setTried] = useState(false);
  const change = useMutation({
    mutationFn: () => api.call("staff.change_password", { current, next }),
    onSuccess: () => {
      toasts.add({ title: t("me.passwordChanged") });
      onClose();
    },
  });
  const isWrong = change.error instanceof StaffRefusal && change.error.fields.includes("current");
  const currentProblem = isWrong ? change.error?.message : undefined;
  return (
    <FormDialog
      title={t("me.changePassword")}
      description={t("me.changePasswordHelp")}
      action={t("me.changePassword")}
      pending={change.isPending}
      problem={change.error && !isWrong ? explain(change.error) : undefined}
      onClose={onClose}
      onSubmit={() => {
        setTried(true);
        if (current && next.length >= shortestPassword) change.mutate();
      }}
    >
      <PasswordField
        label={t("me.currentPassword")}
        autoComplete="current-password"
        value={current}
        onChange={({ target }) => {
          setCurrent(target.value);
          change.reset();
        }}
        error={tried && !current ? t("signIn.passwordMissing") : currentProblem}
      />
      <PasswordField
        label={t("me.newPassword")}
        autoComplete="new-password"
        help={t("signIn.passwordRule")}
        value={next}
        onChange={({ target }) => setNext(target.value)}
        error={tried && next.length < shortestPassword ? t("signIn.passwordRule") : undefined}
      />
    </FormDialog>
  );
}
