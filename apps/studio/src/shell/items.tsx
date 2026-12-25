import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

import { groups, useMenu, type MenuItem } from "./menu.ts";

/** Everything that this person can open, in groups. */
export function MenuItems({ onOpen }: { onOpen?: () => void }) {
  const { t } = useTranslation("start");
  const items = useMenu();
  return groups.map((group) => {
    const inside = items.filter((item) => item.group === group);
    if (!inside.length) return null;
    const heading = group === "website" || group === "daily" || group === "reports";
    return (
      <div key={group}>
        {heading && (
          <h2 className="text-rail-muted px-3 pb-1 text-sm font-normal tracking-normal">
            {t(`shell.${group}`)}
          </h2>
        )}
        <ul>
          {inside.map((item) => (
            <li key={`${item.link.to} ${item.label}`}>
              <Link
                {...item.link}
                activeOptions={{ exact: item.link.to === "/" }}
                {...(onOpen && { onClick: onOpen })}
                className="hover:bg-rail-raised aria-[current=page]:bg-rail-raised flex min-h-11 items-center justify-between gap-2 rounded-lg px-3 py-1.5 transition-colors duration-150 aria-[current=page]:font-semibold lg:min-h-9"
              >
                <span className="min-w-0 wrap-anywhere">{item.label}</span>
                {item.useWaiting && <Waiting useWaiting={item.useWaiting} />}
              </Link>
            </li>
          ))}
        </ul>
      </div>
    );
  });
}

export function Waiting({ useWaiting }: Required<Pick<MenuItem, "useWaiting">>) {
  const { t } = useTranslation("start");
  const count = useWaiting();
  if (!count) return null;
  return (
    <span className="bg-rail-badge text-rail-badge-ink inline-block min-w-5 rounded-full px-1.5 text-center text-xs font-bold whitespace-nowrap">
      {count < 100 ? count : "99+"}
      <span className="sr-only"> {t("shell.waiting")}</span>
    </span>
  );
}
