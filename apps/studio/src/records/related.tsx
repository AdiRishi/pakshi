import { LinkList, Section, useFormat } from "@repo/ui";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import { ask } from "../api.ts";
import { useDescribe } from "../fields/describe.ts";
import { useWords } from "../i18n/words.ts";
import { useSite, type Collection } from "../shell/site.ts";
import { linkToRecord } from "./link.ts";
import { words } from "./words.ts";

/** The records elsewhere that point at this one, such as the bookings of a class. */
export function Related({
  collection,
  id,
  title,
}: {
  collection: string;
  id: string;
  title: string;
}) {
  const { collections } = useSite();
  return collections
    .filter(({ made }) => made === "records" || made === "form")
    .flatMap((other) =>
      Object.entries(other.fields).flatMap(([name, field]) =>
        field.kind === "reference" && field.to === collection && other.filters.includes(name)
          ? [
              <RecordsOf
                key={`${other.name} ${name}`}
                collection={other}
                by={{ field: name, isMany: field.many ?? false, id, title }}
              />,
            ]
          : [],
      ),
    );
}

const most = 10;

interface RecordsOfProps {
  collection: Collection;
  /** The field that points at what they belong to, and that one with its name. */
  by: {
    readonly field: string;
    readonly isMany?: boolean;
    readonly id: string;
    readonly title: string;
  };
}

/** The newest records of something, on its page. Nothing if there are none. */
export function RecordsOf({ collection, by }: RecordsOfProps) {
  const text = useWords(words);
  const { moment } = useFormat();
  const describe = useDescribe();
  const { name, label, fields, columns } = collection;
  const { data } = useQuery(
    ask("records.list", {
      collection: name,
      show: "all",
      search: null,
      where: { [by.field]: by.isMany ? { has: by.id } : by.id },
      orderBy: [],
      limit: most,
      cursor: null,
    }),
  );
  if (!data?.items.length) return null;
  const more = columns.filter((column) => column !== by.field && fields[column]).slice(0, 3);
  return (
    <Section
      title={label}
      action={
        data.nextCursor === null
          ? undefined
          : {
              label: text.all,
              link: (
                <Link
                  to="/records/$collection"
                  params={{ collection: name }}
                  search={{
                    list: "all",
                    filters: { [by.field]: { picked: [{ value: by.id, label: by.title }] } },
                  }}
                />
              ),
            }
      }
    >
      <LinkList
        label={label}
        rows={data.items.map((record) => ({
          id: record.id,
          label: record.title || text.untitled,
          detail:
            more
              .flatMap((column) => {
                const field = fields[column];
                const said = field && describe(field, record.values[column], data.titles);
                return said && said !== record.title ? [said] : [];
              })
              .join(", ") || undefined,
          end: moment(record.createdAt),
          link: <Link {...linkToRecord(collection, record.id)} />,
        }))}
      />
    </Section>
  );
}
