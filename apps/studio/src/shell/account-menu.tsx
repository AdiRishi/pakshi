import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { LogOut, Settings } from "lucide-react";
import { useTranslation } from "react-i18next";

import { api, meQuery } from "../api.ts";
import { Menu, MenuItem } from "../components/menu.tsx";
import { toasts } from "../components/toasts.tsx";
import { useExplain } from "../errors.ts";

export function useSignOut() {
  const { t } = useTranslation();
  const client = useQueryClient();
  const explain = useExplain();
  return useMutation({
    mutationFn: () => api.call("staff.sign_out", {}),
    onSuccess: () => {
      // The next person must find nothing of this one, not even in memory.
      client.clear();
      client.setQueryData(meQuery.queryKey, null);
      location.assign("/studio/");
    },
    onError: (error) =>
      toasts.add({ type: "error", title: t("shell.stillSignedIn"), description: explain(error) }),
  });
}

type AccountMenuProps = Pick<Parameters<typeof Menu>[0], "trigger" | "side" | "align">;

export function AccountMenu(props: AccountMenuProps) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const signOut = useSignOut();
  return (
    <Menu {...props}>
      <MenuItem
        onClick={() => {
          navigate({ to: "/me" }).catch(reportError);
        }}
      >
        <Settings aria-hidden />
        {t("me.title")}
      </MenuItem>
      <MenuItem onClick={() => signOut.mutate()}>
        <LogOut aria-hidden />
        {t("shell.signOut")}
      </MenuItem>
    </Menu>
  );
}
