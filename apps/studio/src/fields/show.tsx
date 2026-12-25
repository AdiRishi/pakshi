import type { FieldDefinition, Fields } from "@repo/definition";
import type { Json } from "@repo/definition/wire";
import { Link } from "@tanstack/react-router";
import { ExternalLink, FileText } from "lucide-react";
import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { CopyIcon } from "../components/copy-button.tsx";
import { formatBytes } from "../format/bytes.ts";
import { Detail, Details } from "../layout/details.tsx";
import { useClock, useCollection, useSite } from "../shell/site.ts";
import { nameOf, titleIn, useDescribe, type Titles } from "./describe.ts";
import { isRecording, Player } from "./player.tsx";
import {
  isBlank,
  readFile,
  readImage,
  readItems,
  readPrivateLink,
  readRichText,
  readText,
  readTexts,
  type Values,
} from "./values.ts";

export const linkClass =
  "text-accent decoration-accent/40 underline underline-offset-4 wrap-anywhere";

interface ShowProps {
  field: FieldDefinition;
  value: Json | undefined;
  titles: Titles;
}

/** One value in full, for reading. */
export function Show({ field, value, titles }: ShowProps): ReactNode {
  const { t } = useTranslation();
  const describe = useDescribe();
  const { locale } = useClock();
  const { address } = useSite();
  if (isBlank(value)) return <span className="text-muted-foreground">{t("fields.nothing")}</span>;

  switch (field.kind) {
    case "text": {
      const text = readText(value) ?? "";
      const opens = { email: `mailto:${text}`, phone: `tel:${text}`, url: text };
      if (!field.format) return <span className="wrap-anywhere whitespace-pre-line">{text}</span>;
      return (
        <a
          href={opens[field.format]}
          className={linkClass}
          {...(field.format === "url" && { target: "_blank", rel: "noreferrer" })}
        >
          {text}
        </a>
      );
    }
    case "reference": {
      const ids = field.many ? readTexts(value) : [readText(value) ?? ""];
      return (
        <span className="flex flex-wrap gap-x-4 gap-y-1">
          {ids.map((id) => (
            <Reference
              key={id}
              collection={field.to}
              id={id}
              title={titleIn(titles, field.to, id)}
            />
          ))}
        </span>
      );
    }
    case "image": {
      const image = readImage(value);
      return (
        image && (
          <a href={image.url} target="_blank" rel="noreferrer" className="inline-block">
            <img
              src={image.url}
              alt={image.alt || t("fields.picture")}
              className="bg-wash max-h-56 max-w-full rounded-lg"
            />
          </a>
        )
      );
    }
    case "file": {
      const file = readFile(value);
      return (
        file && (
          <span className="grid justify-items-start gap-1.5">
            {isRecording(file) && <Player key={file.id} file={file} label={file.name} />}
            <a href={file.url} target="_blank" rel="noreferrer" className={linkClass}>
              <FileText aria-hidden className="mr-1.5 inline size-4 align-[-0.15em]" />
              {file.name}
              <span className="text-muted-foreground"> {formatBytes(file.bytes, locale)}</span>
            </a>
          </span>
        )
      );
    }
    case "privateLink": {
      const link = readPrivateLink(value);
      const url = new URL(link?.url ?? "", address).href;
      return (
        link && (
          <span className="flex items-center gap-1">
            <a href={url} target="_blank" rel="noreferrer" className={`${linkClass} min-w-0`}>
              {url.replace(/^https?:\/\//u, "")}
              <ExternalLink aria-hidden className="ml-1.5 inline size-3.5" />
            </a>
            <CopyIcon text={url} label={t("fields.copyLink")} />
          </span>
        )
      );
    }
    case "richText":
      return <span className="whitespace-pre-line">{readRichText(value)?.plain}</span>;
    case "list":
    case "blocks": {
      const inside = field.kind === "list" ? Object.entries(field.fields) : [];
      const [only] = inside;
      // Its name is that of the list already.
      if (only && inside.length === 1)
        return (
          <ul className="grid gap-1">
            {readItems(value).map((item) => (
              <li key={item.id}>
                <Show field={only[1]} value={item[only[0]]} titles={titles} />
              </li>
            ))}
          </ul>
        );
      return (
        <ol className="grid gap-3">
          {readItems(value).map((item) => (
            <li key={item.id} className="border-line border-l-2 pl-4">
              <ShowAll
                fields={
                  field.kind === "list"
                    ? field.fields
                    : (field.types[readText(item.type) ?? ""] ?? {})
                }
                values={item}
                titles={titles}
              />
            </li>
          ))}
        </ol>
      );
    }
    default:
      return describe(field, value, titles);
  }
}

/** An entry or a record by its title, as a link to its page. */
export function Reference({
  collection,
  id,
  title,
}: {
  collection: string;
  id: string;
  title: string | undefined;
}) {
  const { t } = useTranslation();
  const known = useCollection(collection);
  if (title === undefined) return <span className="text-muted-foreground">{t("fields.gone")}</span>;
  const text = title || t("common.untitled");
  if (!known) return <span>{text}</span>;
  return (
    <Link
      to={
        known.made === "content" || known.made === "single"
          ? "/content/$collection/$id"
          : known.made === "form"
            ? "/messages/$form/$id"
            : "/records/$collection/$id"
      }
      params={{ collection, form: collection, id }}
      className={linkClass}
    >
      {text}
    </Link>
  );
}

export function ShowAll({
  fields,
  values,
  titles,
}: {
  fields: Fields;
  values: Values;
  titles: Titles;
}) {
  return (
    <Details>
      {Object.entries(fields).map(([name, field]) => (
        <Detail key={name} label={nameOf(name, field)}>
          <Show field={field} value={values[name]} titles={titles} />
        </Detail>
      ))}
    </Details>
  );
}
