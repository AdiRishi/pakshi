import { Menu as BaseMenu } from "@base-ui/react/menu";
import { Link, useMatchRoute } from "@tanstack/react-router";
import { Menu as MenuIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Menu, menuItemClass } from "../components/menu.tsx";
import type { Area } from "./areas.ts";
import { RecordsLabel } from "./records-label.tsx";

/** Holds the areas that don't fit beside each other on a phone. */
export function MoreAreas({ areas }: { areas: readonly Area[] }) {
  const { t } = useTranslation();
  const matchRoute = useMatchRoute();
  const inside = areas.some(({ to }) => matchRoute({ to, fuzzy: true }));
  return (
    <Menu
      side="top"
      align="end"
      trigger={
        <button
          type="button"
          data-inside={inside || undefined}
          className="text-river-muted grid justify-items-center gap-1 px-0.5 py-2 text-xs data-inside:text-white data-popup-open:text-white max-[22.5rem]:text-[0.6875rem]"
        >
          <MenuIcon aria-hidden className="size-5" />
          {t("shell.more")}
        </button>
      }
    >
      {areas.map(({ to, label, icon: Icon }) => (
        <BaseMenu.Item key={to} render={<Link to={to} />} className={menuItemClass}>
          <Icon aria-hidden />
          {label === "records" ? <RecordsLabel /> : t(`shell.${label}`)}
        </BaseMenu.Item>
      ))}
    </Menu>
  );
}
