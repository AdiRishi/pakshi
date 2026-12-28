import { ActionMenu, Initial } from "@repo/ui";
import { Link } from "@tanstack/react-router";
import { ChevronsUpDown, LogOut, UserRound } from "lucide-react";

import { useWords } from "../i18n/words.ts";
import { useMe } from "./me.ts";
import { words } from "./words.ts";

/** Who is signed in, and what is about them alone. */
export function Account() {
  const { account, signOut } = useWords(words);
  const { name, email, role } = useMe();
  return (
    <div className="[&>button]:h-auto [&>button]:w-full [&>button]:px-2 [&>button]:py-1.5">
      <ActionMenu
        variant="quiet"
        label={`${name} ${email}, ${account}`}
        groups={[
          [{ label: account, icon: <UserRound aria-hidden />, link: <Link to="/me" /> }],
          [{ label: signOut, icon: <LogOut aria-hidden />, link: <Link to="/sign-out" /> }],
        ]}
      >
        <Initial of={name} />
        <span className="min-w-0 flex-1 text-start">
          <span className="block truncate font-medium">{name}</span>{" "}
          <span className="text-muted-foreground block truncate text-xs font-normal">
            {role.label}
          </span>
        </span>
        <ChevronsUpDown aria-hidden />
      </ActionMenu>
    </div>
  );
}
