import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useTranslation } from "react-i18next";

import { ask } from "../api.ts";
import { nameOf, useDescribe } from "../fields/describe.ts";
import { formatRecent } from "../format/dates.ts";
import { useClock, useSite, type Collection } from "../shell/site.ts";

/** The records elsewhere that point at this one, such as the bookings of a class. */
export function Related({ collection, id }: { collection: string; id: string }) {
  const { collections } = useSite();
  return collections
    .filter(({ made }) => made === "records" || made === "form")
    .flatMap((other) =>
      Object.entries(other.fields).flatMap(([name, field]) =>
        field.kind === "reference" && field.to === collection && other.filters.includes(name)
          ? [
              <PointingHere
                key={`${other.name} ${name}`}
                other={other}
                field={name}
                isMany={field.many === true}
                id={id}
              />,
            ]
          : [],
      ),
    );
}

const most = 10;

function PointingHere({
  other,
  field,
  isMany,
  id,
}: {
  other: Collection;
  field: string;
  isMany: boolean;
  id: string;
}) {
  const { t } = useTranslation();
  const clock = useClock();
  const describe = useDescribe();
  const where = { [field]: isMany ? { has: id } : id };
  const { data } = useQuery(
    ask("records.list", {
      collection: other.name,
      show: "all",
      search: null,
      where,
      orderBy: [],
      limit: most,
      cursor: null,
    }),
  );
  if (!data?.items.length) return null;
  const form = other.made === "form";
  const more = other.columns.filter((name) => name !== field && other.fields[name]).slice(0, 3);
  return (
    <section className="mt-10">
      <div className="mb-2 flex items-baseline justify-between gap-4">
        <h2 className="text-lg">{other.label}</h2>
        {data.nextCursor && (
          <Link
            {...(form
              ? { to: "/messages/$form", params: { form: other.name } }
              : { to: "/records/$collection", params: { collection: other.name } })}
            search={{ where }}
            className="underline underline-offset-4"
          >
            {t("listing.showAll")}
          </Link>
        )}
      </div>
      <ul className="divide-line border-line divide-y border-y">
        {data.items.map((record) => (
          <li key={record.id}>
            <Link
              {...(form
                ? { to: "/messages/$form/$id", params: { form: other.name, id: record.id } }
                : {
                    to: "/records/$collection/$id",
                    params: { collection: other.name, id: record.id },
                  })}
              className="hover:bg-wash flex flex-wrap items-baseline gap-x-4 gap-y-1 px-2 py-3"
            >
              <span className="font-medium">{record.title || t("fields.untitled")}</span>
              <span className="text-muted flex min-w-0 flex-1 flex-wrap gap-x-4">
                {more.map((name) => {
                  const definition = other.fields[name];
                  const text = definition && describe(definition, record.values[name], data.titles);
                  return (
                    text &&
                    text !== record.title && (
                      <span key={name} className="line-clamp-1" title={nameOf(name, definition)}>
                        {text}
                      </span>
                    )
                  );
                })}
              </span>
              <span className="text-muted text-sm">{formatRecent(record.createdAt, clock)}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
