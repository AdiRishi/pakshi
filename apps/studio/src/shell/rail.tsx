import { Link } from "@tanstack/react-router";
import { ExternalLink, LogOut } from "lucide-react";
import { useTranslation } from "react-i18next";

import { MenuItems } from "./items.tsx";
import { useMe } from "./me.ts";
import { useSignOut } from "./sign-out.ts";
import { useSite } from "./site.ts";

/** The menu beside the page, where there is room for it. */
export function Rail() {
  const { t } = useTranslation("start");
  const { name, address } = useSite();
  const me = useMe();
  const signOut = useSignOut();
  return (
    <header className="on-rail bg-rail text-rail-ink sticky top-0 hidden h-dvh flex-col lg:flex">
      <div className="px-6 pt-7 pb-5">
        <p className="text-lg leading-snug font-bold tracking-tight text-balance">{name}</p>
        <a
          href={address}
          target="_blank"
          rel="noreferrer"
          className="text-rail-muted hover:text-rail-ink mt-0.5 inline-flex items-center gap-1.5 text-sm"
        >
          {t("shell.seeSite")}
          <ExternalLink aria-hidden className="size-3.5" />
        </a>
      </div>
      <nav
        aria-label={t("shell.menu")}
        className="relative flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-3 pb-4"
      >
        <MenuItems />
      </nav>
      <div className="flex items-center gap-1 p-3">
        <Link
          to="/me"
          title={t("menu.me")}
          className="hover:bg-rail-raised aria-[current=page]:bg-rail-raised flex min-h-11 min-w-0 flex-1 flex-col justify-center rounded-lg px-3 py-1.5"
        >
          <span className="truncate leading-tight">{me.name}</span>
          <span className="text-rail-muted text-sm leading-tight">{t("menu.me")}</span>
        </Link>
        <button
          type="button"
          aria-label={t("shell.signOut")}
          title={t("shell.signOut")}
          onClick={() => signOut.mutate()}
          className="hover:bg-rail-raised text-rail-muted hover:text-rail-ink grid size-11 place-items-center rounded-lg"
        >
          <LogOut aria-hidden className="size-4.5" />
        </button>
      </div>
    </header>
  );
}
