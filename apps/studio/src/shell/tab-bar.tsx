import { Link } from "@tanstack/react-router";
import { Menu as MenuIcon } from "lucide-react";
import { lazy, startTransition, Suspense, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import { Waiting } from "./items.tsx";
import { useMenu, type ShownItem } from "./menu.ts";
import { loadPart } from "./part.ts";

// Dialogs are heavy, and most first pages have none.
const loadMenu = () => loadPart(() => import("./phone-menu.tsx"));
const PhoneMenu = lazy(async () => ({ default: (await loadMenu()).PhoneMenu }));

const tabClass =
  "text-rail-muted aria-[current=page]:text-rail-ink flex min-w-0 flex-1 flex-col items-center gap-1 pt-2.5 pb-2 text-xs aria-[current=page]:font-semibold [&_svg]:size-5.5";

/** A phone has room for the start and two more, and what comes in every day goes first. */
function chooseTabs(items: readonly ShownItem[]) {
  const [start, ...rest] = items;
  const daily = rest.filter(({ group }) => group === "daily" || group === "shop");
  const waiting = daily.filter((item) => item.useWaiting);
  const others = rest.filter((item) => !waiting.includes(item) && item.group !== "manage");
  // Orders and records that wait for staff come before those that nobody has to do anything with.
  const lead = waiting.filter(
    ({ link }) => link.to === "/shop/orders" || link.to === "/records/$collection",
  );
  const first = [...lead, ...daily.filter((item) => !item.useWaiting), ...others];
  return [
    ...(start ? [start] : []),
    ...[...new Set([...first.slice(0, 1), ...waiting, ...first])].slice(0, 2),
  ];
}

export function TabBar() {
  const { t } = useTranslation("start");
  const tabs = chooseTabs(useMenu());
  // Undefined until somebody opens it, and then it stays for the way out.
  const [open, setOpen] = useState<boolean>();
  useEffect(() => {
    if (matchMedia("(width < 64rem)").matches) loadMenu().catch(() => {});
  }, []);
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
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open ?? false}
        // Outside of a transition, React waits before it shows what a Suspense brings.
        onClick={() => startTransition(() => setOpen(true))}
        className={tabClass}
      >
        <MenuIcon aria-hidden />
        <span>{t("shell.menu")}</span>
      </button>
      <Suspense>
        {open !== undefined && <PhoneMenu open={open} onClose={() => setOpen(false)} />}
      </Suspense>
    </nav>
  );
}
