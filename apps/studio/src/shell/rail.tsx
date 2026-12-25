import { ChevronsUpDown, ExternalLink } from "lucide-react";
import { useTranslation } from "react-i18next";

import { AccountMenu } from "./account-menu.tsx";
import { MenuItems } from "./items.tsx";
import { useMe } from "./me.ts";
import { useSite } from "./site.ts";

/** The menu beside the page, where there is room for it. */
export function Rail() {
  const { t } = useTranslation();
  const { name, address } = useSite();
  const me = useMe();
  return (
    <div className="on-rail bg-rail text-rail-ink sticky top-0 hidden h-dvh flex-col lg:flex">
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
      <div className="p-3">
        <AccountMenu
          side="top"
          trigger={
            <button
              type="button"
              className="hover:bg-rail-raised data-popup-open:bg-rail-raised flex min-h-11 w-full items-center gap-2 rounded-lg px-3 text-left"
            >
              <span className="min-w-0 flex-1 truncate">{me.name}</span>
              <ChevronsUpDown aria-hidden className="text-rail-muted size-4 shrink-0" />
            </button>
          }
        />
      </div>
    </div>
  );
}
