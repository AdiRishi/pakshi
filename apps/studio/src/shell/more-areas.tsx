import { Menu as BaseMenu } from "@base-ui/react/menu";
import { Link, useMatchRoute } from "@tanstack/react-router";
import { Menu as MenuIcon } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Menu, menuItemClass } from "../components/menu.tsx";
import { Badge, type Area } from "./navigation.tsx";

/** Holds the areas that don't fit beside each other on a phone. */
export function MoreAreas({ areas }: { areas: readonly Area[] }) {
  const { t } = useTranslation();
  const matchRoute = useMatchRoute();
  const inside = areas.some(({ places }) =>
    places.some(({ address }) => matchRoute({ to: address, fuzzy: true })),
  );
  return (
    <Menu
      side="top"
      align="end"
      trigger={
        <button
          type="button"
          data-inside={inside || undefined}
          className="text-river-muted relative grid justify-items-center gap-1 px-0.5 py-2 text-xs data-inside:text-white data-popup-open:text-white max-[22.5rem]:text-[0.6875rem]"
        >
          <MenuIcon aria-hidden className="size-5" />
          {t("shell.more")}
          <span className="absolute top-1 left-[calc(50%+0.5rem)]">
            <Badge places={areas.flatMap(({ places }) => places)} />
          </span>
        </button>
      }
    >
      {areas.map(({ key, label, icon: Icon, first, places }) => (
        <BaseMenu.Item key={key} render={<Link to={first.address} />} className={menuItemClass}>
          <Icon aria-hidden />
          <span className="flex-1">{label}</span>
          <Badge places={places} />
        </BaseMenu.Item>
      ))}
    </Menu>
  );
}
