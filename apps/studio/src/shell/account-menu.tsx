import { Menu as BaseMenu } from "@base-ui/react/menu";
import { useMutation } from "@tanstack/react-query";
import { Check, ChevronsUpDown, CircleUserRound, KeyRound, LogOut } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { api, describeError } from "../api.ts";
import { Avatar } from "../components/avatar.tsx";
import { Menu, MenuItem, menuItemClass } from "../components/menu.tsx";
import { toasts } from "../components/toasts.tsx";
import { siteName } from "../format.ts";
import { languages, Language, setLanguage } from "../i18n/index.ts";
import { useSession } from "../session.ts";
import { ChangePassword } from "./change-password.tsx";

export function AccountMenu({ placement }: { placement: "sidebar" | "tabs" }) {
  const { t, i18n } = useTranslation();
  const session = useSession();
  const [changing, setChanging] = useState(false);
  const signOut = useMutation({
    mutationFn: () => api.signOut(),
    // A fresh page is the only way to be sure nothing the member read stays in memory.
    onSuccess: () => location.replace(location.pathname),
    onError: (error) =>
      toasts.add({
        type: "error",
        title: t("shell.signOutFailed"),
        description: describeError(t, error),
      }),
  });

  return (
    <>
      <Menu
        side="top"
        align={placement === "sidebar" ? "start" : "end"}
        trigger={
          placement === "sidebar" ? (
            <button
              type="button"
              className="hover:bg-river-hover data-popup-open:bg-river-hover flex w-full items-center gap-2.5 rounded-lg p-1.5 text-left"
            >
              <Avatar name={session.name} />
              <span className="min-w-0 flex-1 truncate font-medium text-white">{session.name}</span>
              <ChevronsUpDown aria-hidden className="text-river-muted mr-1 size-4" />
            </button>
          ) : (
            <button
              type="button"
              className="text-river-muted grid justify-items-center gap-1 px-0.5 py-2 text-xs data-popup-open:text-white max-[22.5rem]:text-[0.6875rem]"
            >
              <CircleUserRound aria-hidden className="size-5" />
              {t("shell.account")}
            </button>
          )
        }
      >
        <div className="px-2.5 pt-1.5 pb-2.5">
          <p className="font-medium">{session.name}</p>
          <p className="text-muted wrap-anywhere">{session.email}</p>
          {placement === "tabs" && <p className="text-muted mt-1">{siteName(session.project)}</p>}
        </div>
        <BaseMenu.RadioGroup
          aria-label={t("common.language")}
          value={Language.parse(i18n.language)}
          onValueChange={(language: Language) => {
            setLanguage(language).catch(reportError);
          }}
          className="border-line border-y py-1.5"
        >
          {Language.options.map((language) => (
            <BaseMenu.RadioItem
              key={language}
              value={language}
              lang={language}
              className={menuItemClass}
            >
              <span className="flex-1">{languages[language]}</span>
              <BaseMenu.RadioItemIndicator>
                <Check aria-hidden />
              </BaseMenu.RadioItemIndicator>
            </BaseMenu.RadioItem>
          ))}
        </BaseMenu.RadioGroup>
        <div className="pt-1.5">
          <MenuItem onClick={() => setChanging(true)}>
            <KeyRound aria-hidden />
            {t("password.title")}
          </MenuItem>
          <MenuItem onClick={() => signOut.mutate()}>
            <LogOut aria-hidden />
            {t("shell.signOut")}
          </MenuItem>
        </div>
      </Menu>
      {changing && <ChangePassword onClose={() => setChanging(false)} />}
    </>
  );
}
