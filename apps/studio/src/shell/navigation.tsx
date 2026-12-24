import type { StudioEntry } from "@pakshi/staff";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import clsx from "clsx";
import type { LucideIcon } from "lucide-react";
import { Fragment } from "react";
import { useTranslation } from "react-i18next";

import { badgesQuery } from "../api.ts";
import { readLabel } from "../i18n/index.ts";
import { placesIn, useEntries, type Place } from "./entries.ts";
import { iconFor } from "./icon.ts";

/** One item of the navigation. */
export interface Area {
  key: string;
  label: string;
  icon: LucideIcon;
  /** Where it leads, which is the first place of a group. */
  first: Place;
  places: readonly Place[];
}

/** The group of the Runtime's own screens, where staff find what went wrong. */
const activity = "activity";

/** A group with one entry shows as that entry, except Activity, which staff know by its name. */
function areaOf(entry: StudioEntry): Area[] {
  const places = placesIn([entry]);
  const [first, another] = places;
  if (!first) return [];
  const grouped = another || (entry.type === "group" && entry.name === activity);
  return [
    {
      key: entry.type === "group" ? entry.name : entry.address,
      label: readLabel(grouped ? entry.label : first.label),
      icon: iconFor(first.icon ?? entry.icon),
      first,
      places,
    },
  ];
}

export const useAreas = () => useEntries().flatMap(areaOf);

const itemClass =
  "group text-river-muted aria-[current=page]:not-has-[+ul]:bg-river-hover flex h-9 items-center gap-2.5 rounded-lg px-2.5 transition-colors duration-150 hover:text-white aria-[current=page]:font-medium aria-[current=page]:text-white";
const sectionClass =
  "text-river-muted aria-[current=page]:bg-river-hover flex min-h-8 items-center gap-2.5 rounded-lg py-1 pr-2.5 pl-9 transition-colors duration-150 hover:text-white aria-[current=page]:font-medium aria-[current=page]:text-white";

export function Sidebar() {
  const { t } = useTranslation();
  const areas = useAreas();
  return (
    <nav
      aria-label={t("shell.nav")}
      className="mt-5 grid scroll-pb-10 gap-0.5 overflow-y-auto p-0.5"
    >
      {areas.map(({ key, label, icon: Icon, first, places }) => (
        <Fragment key={key}>
          <Link
            to={first.address}
            activeOptions={{ includeSearch: false }}
            // In a long list, a problem stays in view at the bottom.
            className={clsx(
              itemClass,
              key === activity &&
                "has-data-waiting:bg-river has-data-waiting:sticky has-data-waiting:bottom-0 has-data-waiting:z-10",
            )}
          >
            <Icon aria-hidden className="group-aria-[current=page]:text-mint size-4" />
            <span className="min-w-0 flex-1 truncate">{label}</span>
            <Badge places={places} />
          </Link>
          {places.length > 1 && (
            <ul aria-label={label} className="mb-1.5 grid gap-0.5">
              {places.map((place) => (
                <li key={place.address}>
                  <Link
                    to={place.address}
                    activeOptions={{ includeSearch: false }}
                    className={sectionClass}
                  >
                    <span className="min-w-0 flex-1 truncate">{readLabel(place.label)}</span>
                    <Badge places={[place]} />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Fragment>
      ))}
    </nav>
  );
}

/** What waits in these places together. */
export function Badge({ places }: { places: readonly Place[] }) {
  const { t } = useTranslation();
  const wanted = places.filter(({ badge }) => badge);
  const { data: counts = {} } = useQuery({ ...badgesQuery, enabled: wanted.length > 0 });
  const count = wanted.reduce((sum, { address }) => sum + (counts[address] ?? 0), 0);
  if (!count) return null;
  return (
    <span
      data-waiting
      className="bg-mint text-river grid h-4.5 min-w-4.5 place-items-center rounded-full px-1.5 text-xs leading-none font-semibold tabular-nums"
    >
      <span aria-hidden>{count > 99 ? "99+" : count}</span>
      <span className="sr-only">{t("shell.waiting", { count })}</span>
    </span>
  );
}
