import { labelOf, type FieldDefinition, type Fields } from "@repo/definition";
import { isSafeLink, linkedPage, type Json } from "@repo/definition/wire";
import { CopyButton, Facts, TextLink } from "@repo/ui";
import { Link } from "@tanstack/react-router";
import { ExternalLink, FileText } from "lucide-react";
import type { ReactNode } from "react";

import { Anchor } from "../components/anchor.tsx";
import { formatBytes } from "../format/bytes.ts";
import { useWords } from "../i18n/words.ts";
import { linkToRecord } from "../records/link.ts";
import { useClock, useCollection, useSite } from "../shell/site.ts";
import { titleIn, useDescribe, useTitleOf, type Titles } from "./describe.ts";
import { Formatted } from "./formatted.tsx";
import { richLines } from "./lines.ts";
import { isRecording, Player } from "./player.tsx";
import {
  hidesAmounts,
  isBlank,
  readFile,
  readImage,
  readItems,
  readJson,
  readLines,
  readObject,
  readPrivateLink,
  readText,
  readTexts,
  type Values,
} from "./values.ts";
import { words } from "./words.ts";

export const linkClass =
  "text-accent decoration-accent/40 underline underline-offset-4 wrap-anywhere";

interface ShowProps {
  field: FieldDefinition;
  value: Json | undefined;
  titles: Titles;
}

/** One value in full, for reading. */
export function Show({ field, value, titles }: ShowProps): ReactNode {
  const text = useWords(words);
  const describe = useDescribe();
  const { locale } = useClock();
  const { address } = useSite();
  if (isBlank(value)) return <span className="text-muted-foreground">{text.nothing}</span>;

  switch (field.kind) {
    case "money":
    case "amount":
    case "price":
      return hidesAmounts(value) ? (
        <span className="text-muted-foreground">{text.hiddenAmount}</span>
      ) : (
        describe(field, value, titles)
      );
    case "text": {
      const written = readText(value) ?? "";
      const opens = { email: `mailto:${written}`, phone: `tel:${written}`, url: written };
      if (!field.format)
        return <span className="wrap-anywhere whitespace-pre-line">{written}</span>;
      return (
        <TextLink
          link={
            <Anchor
              href={opens[field.format]}
              target={field.format === "url" ? "_blank" : undefined}
            />
          }
        >
          {written}
        </TextLink>
      );
    }
    case "reference": {
      const ids = field.many ? readTexts(value) : [readText(value) ?? ""];
      return (
        <span className="flex flex-wrap gap-x-4 gap-y-1">
          {ids.map((id) => (
            <Reference key={id} collection={field.to} id={id} titles={titles} />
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
              alt={image.alt || text.picture}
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
            <TextLink link={<Anchor href={file.url} target="_blank" />}>
              <FileText aria-hidden className="mr-1.5 inline size-4 align-[-0.15em]" />
              {file.name}
              <span className="text-muted-foreground"> {formatBytes(file.bytes, locale)}</span>
            </TextLink>
          </span>
        )
      );
    }
    case "link": {
      const link = readText(value) ?? "";
      const page = linkedPage(link);
      if (page) return <Reference collection={page.collection} id={page.id} titles={titles} />;
      const leads = describe(field, value, titles);
      return isSafeLink(link) ? (
        <TextLink link={<Anchor href={new URL(link, address).href} target="_blank" />}>
          {leads}
        </TextLink>
      ) : (
        leads
      );
    }
    case "privateLink": {
      const link = readPrivateLink(value);
      const url = new URL(link?.url ?? "", address).href;
      return (
        link && (
          <span className="flex items-center gap-1">
            <TextLink link={<Anchor href={url} target="_blank" />}>
              {url.replace(/^https?:\/\//u, "")}
              <ExternalLink aria-hidden className="ml-1.5 inline size-3.5" />
            </TextLink>
            <CopyButton text={url} label={text.copyLink} />
          </span>
        )
      );
    }
    case "address":
      return (
        <address className="not-italic">
          {readLines(value).map((line) => (
            <span key={line} className="block wrap-anywhere">
              {line}
            </span>
          ))}
        </address>
      );
    case "json":
      return (
        <pre className="max-h-72 overflow-auto text-sm wrap-anywhere whitespace-pre-wrap">
          {JSON.stringify(readJson(value) ?? null, null, 2)}
        </pre>
      );
    case "group":
      return <ShowAll fields={field.fields} values={readObject(value) ?? {}} titles={titles} />;
    case "richText":
      return <Formatted field={field} lines={richLines(value)} titles={titles} />;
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
  titles,
}: {
  collection: string;
  id: string;
  titles: Titles;
}) {
  const title = useTitleOf()(titles, collection, id);
  const known = useCollection(collection);
  if (titleIn(titles, collection, id) === undefined)
    return <span className="text-muted-foreground">{title}</span>;
  if (!known) return <span>{title}</span>;
  return <TextLink link={<Link {...linkToRecord(known, id)} />}>{title}</TextLink>;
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
    <Facts
      items={Object.entries(fields).map(([name, field]) => [
        labelOf(name, field),
        <Show key={name} field={field} value={values[name]} titles={titles} />,
      ])}
    />
  );
}
