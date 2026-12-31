import { StaffRefusal } from "@repo/staff-client";
import {
  Button,
  CheckField,
  Facts,
  Form,
  FormDialog,
  Mark,
  PasswordField,
  RadioField,
  Section,
  TextField,
  useColorScheme,
  useForm,
} from "@repo/ui";
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

import { api, meQuery } from "../api.ts";
import { Language, languages, setLanguage } from "../i18n/index.ts";
import { useWords } from "../i18n/words.ts";
import { useMe } from "../shell/me.ts";
import { Page } from "../shell/page.tsx";
import { isLongEnough } from "../sign-in/password.ts";
import { ConnectAuthenticator, DisconnectAuthenticator, RenewCodes } from "./authenticator.tsx";
import { words } from "./words.ts";

type Open = "password" | "connect" | "disconnect" | "codes";
const themes = ["system", "light", "dark"] as const;

export function AccountPage() {
  const text = useWords(words);
  const me = useMe();
  const [open, setOpen] = useState<Open>();
  const close = () => setOpen(undefined);
  return (
    <Page title={text.title} facts={me.email}>
      <div className="grid max-w-md gap-4">
        <Profile />
        <Section title={text.signingIn}>
          <Facts
            items={[
              [
                text.password,
                <Button
                  key="password"
                  label={text.changePassword}
                  onAction={() => setOpen("password")}
                />,
              ],
              [
                text.phoneCode,
                <div key="app" className="grid justify-items-start gap-2">
                  <Mark tone={me.hasAuthenticator ? "good" : "neutral"}>
                    {me.hasAuthenticator ? text.isOn : text.isOff}
                  </Mark>
                  <p className="text-muted-foreground text-pretty">
                    {me.hasAuthenticator ? text.replacePhone : text.phoneCodeWhy}
                  </p>
                  {me.hasAuthenticator ? (
                    <div className="flex flex-wrap gap-2">
                      <Button label={text.newCodes} onAction={() => setOpen("codes")} />
                      <Button label={text.disconnect} onAction={() => setOpen("disconnect")} />
                    </div>
                  ) : (
                    <Button label={text.setUp} onAction={() => setOpen("connect")} />
                  )}
                </div>,
              ],
            ]}
          />
        </Section>
      </div>
      {open === "password" && <ChangePassword onClose={close} />}
      {open === "connect" && <ConnectAuthenticator onClose={close} />}
      {open === "disconnect" && <DisconnectAuthenticator onClose={close} />}
      {open === "codes" && <RenewCodes onClose={close} />}
    </Page>
  );
}

function Profile() {
  const text = useWords(words);
  const me = useMe();
  const client = useQueryClient();
  const scheme = useColorScheme();
  const form = useForm<{
    name: string;
    getsEmails: boolean;
    language: Language | null;
    theme: (typeof themes)[number] | null;
  }>({
    saved: {
      name: me.name,
      getsEmails: me.getsEmails,
      language: me.language ?? Language.parse(document.documentElement.lang),
      theme: scheme.value,
    },
    required: ["name"],
    save: async ({ name, getsEmails, language, theme }, changes) => {
      if ("name" in changes || "getsEmails" in changes) {
        await api.call("staff.save_settings", { name, getsEmails });
      }
      if (language && "language" in changes) {
        await api.call("staff.choose_language", { language });
        await setLanguage(language);
      }
      if (theme) scheme.set(theme);
      await client.invalidateQueries({ queryKey: meQuery.queryKey });
    },
  });
  return (
    <Form form={form}>
      <TextField label={text.name} autoComplete="name" {...form.field("name")} />
      <CheckField
        label={text.getsEmails}
        hint={text.getsEmailsHint}
        {...form.field("getsEmails")}
      />
      <RadioField
        label={text.language}
        choices={Language.options.map((value) => ({ value, label: languages[value] }))}
        {...form.field("language")}
      />
      <RadioField
        label={text.colours}
        choices={themes.map((value) => ({ value, label: text.themes[value] }))}
        {...form.field("theme")}
      />
    </Form>
  );
}

function ChangePassword({ onClose }: { onClose: () => void }) {
  const text = useWords(words);
  const form = useForm({
    saved: { current: "", next: "" },
    required: ["current", "next"],
    check: ({ next }) => (isLongEnough(next) ? {} : { next: text.passwordHint }),
    save: async (values) => {
      try {
        await api.call("staff.change_password", values);
        return undefined;
      } catch (error) {
        if (error instanceof StaffRefusal && error.fields.includes("current")) {
          return { mistakes: { current: error.message } };
        }
        throw error;
      }
    },
  });
  return (
    <FormDialog
      isOpen
      onOpenChange={(isOpen) => {
        if (!isOpen) onClose();
      }}
      form={form}
      title={text.changePassword}
      description={text.changePasswordWhy}
      submit={text.changePassword}
      done={text.passwordChanged}
    >
      <PasswordField
        label={text.currentPassword}
        autoComplete="current-password"
        {...form.field("current")}
      />
      <PasswordField
        label={text.newPassword}
        hint={text.passwordHint}
        autoComplete="new-password"
        {...form.field("next")}
      />
    </FormDialog>
  );
}
