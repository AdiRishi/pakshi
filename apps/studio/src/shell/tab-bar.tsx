import { Dialog } from "@base-ui/react/dialog";
import { Link } from "@tanstack/react-router";
import { ExternalLink, LogOut, Menu as MenuIcon, Settings, X } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { useSignOut } from "./account-menu.tsx";
import { MenuItems, Waiting } from "./items.tsx";
import { useMe } from "./me.ts";
import { useMenu, type ShownItem } from "./menu.ts";
import { useSite } from "./site.ts";

const tabClass =
  "text-rail-muted aria-[current=page]:text-rail-ink flex min-w-0 flex-1 flex-col items-center gap-1 pt-2.5 pb-2 text-xs aria-[current=page]:font-semibold [&_svg]:size-5.5";

/** A phone has room for the start and two more, and what comes in every day goes first. */
function chooseTabs(items: readonly ShownItem[]) {
  const [start, ...rest] = items;
  const daily = rest.filter(({ group }) => group === "daily");
  const waiting = daily.filter((item) => item.useWaiting);
  const others = rest.filter((item) => !waiting.includes(item) && item.group !== "manage");
  const first = [...daily.filter((item) => !item.useWaiting), ...others];
  return [
    ...(start ? [start] : []),
    ...[...new Set([...first.slice(0, 1), ...waiting, ...first])].slice(0, 2),
  ];
}

export function TabBar() {
  const { t } = useTranslation();
  const tabs = chooseTabs(useMenu());
  const [open, setOpen] = useState(false);
  return (
    <nav
      aria-label={t("shell.menu")}
      className="on-rail bg-rail fixed inset-x-0 bottom-0 z-30 flex px-2 pb-[env(safe-area-inset-bottom)] lg:hidden"
    >
      {tabs.map(({ link, label, icon: Icon, useWaiting }) => (
        <Link
          key={`${link.to} ${label}`}
          {...link}
          activeOptions={{ exact: link.to === "/" }}
          className={tabClass}
        >
          <span className="relative">
            <Icon aria-hidden />
            {useWaiting && (
              <span className="absolute -top-1.5 left-3.5">
                <Waiting useWaiting={useWaiting} />
              </span>
            )}
          </span>
          <span className="max-w-full truncate px-1">{label}</span>
        </Link>
      ))}
      <Dialog.Root open={open} onOpenChange={setOpen}>
        <Dialog.Trigger className={tabClass}>
          <MenuIcon aria-hidden />
          <span>{t("shell.menu")}</span>
        </Dialog.Trigger>
        <Dialog.Portal>
          <Dialog.Popup className="on-rail bg-rail text-rail-ink fixed inset-0 z-40 overflow-y-auto overscroll-contain px-3 pt-3 pb-10 transition duration-200 ease-out data-ending-style:translate-y-4 data-ending-style:opacity-0 data-starting-style:translate-y-4 data-starting-style:opacity-0">
            <Everything onClose={() => setOpen(false)} />
          </Dialog.Popup>
        </Dialog.Portal>
      </Dialog.Root>
    </nav>
  );
}

const rowClass =
  "hover:bg-rail-raised flex min-h-11 w-full items-center gap-3 rounded-lg px-3 text-left [&_svg]:size-4.5";

function Everything({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation();
  const site = useSite();
  const me = useMe();
  const signOut = useSignOut();
  return (
    <>
      <div className="flex items-start justify-between gap-3 pb-4 pl-3">
        <Dialog.Title className="pt-2 text-xl font-bold">{site.name}</Dialog.Title>
        <Dialog.Close aria-label={t("common.close")} className="grid size-11 place-items-center">
          <X aria-hidden className="size-5.5" />
        </Dialog.Close>
      </div>
      <div className="grid gap-6">
        <MenuItems onOpen={onClose} />
        <div className="border-rail-raised border-t pt-4">
          <p className="text-rail-muted px-3 pb-1 text-sm">{me.name}</p>
          <a href={site.address} target="_blank" rel="noreferrer" className={rowClass}>
            <ExternalLink aria-hidden />
            {t("shell.seeSite")}
          </a>
          <Link to="/me" onClick={onClose} className={rowClass}>
            <Settings aria-hidden />
            {t("me.title")}
          </Link>
          <button type="button" onClick={() => signOut.mutate()} className={rowClass}>
            <LogOut aria-hidden />
            {t("shell.signOut")}
          </button>
        </div>
      </div>
    </>
  );
}
