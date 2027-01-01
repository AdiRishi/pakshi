import type { FieldDefinition } from "@repo/definition";
import { moneyText, numberText } from "@repo/definition/numbers";
import { dayText, timeOfDayText } from "@repo/definition/time";
import { linkedPage, type Json } from "@repo/definition/wire";

import type { Answer } from "../api.ts";
import { formatMoment } from "../format/dates.ts";
import { useWords } from "../i18n/words.ts";
import { useClock, useSite } from "../shell/site.ts";
import { plainAddress } from "./lookalikes.ts";
import {
  isBlank,
  readBoolean,
  readFile,
  readImage,
  readItems,
  readJson,
  readLines,
  readMoment,
  readMoney,
  readPrice,
  readNumber,
  readObject,
  readPrivateLink,
  readRichText,
  readText,
  readTexts,
  readTranscript,
  textOfLines,
} from "./values.ts";
import { words } from "./words.ts";

/** What to show instead of the IDs in references. */
export type Titles = Answer<"records.open">["titles"];

export const titleIn = (titles: Titles, collection: string, id: string) =>
  titles.find((title) => title.collection === collection && title.id === id)?.title;

/** Gives a function that says what something is called, or why nobody can say it. */
export function useTitleOf() {
  const text = useWords(words);
  const { collections, accounts } = useSite();
  const isSeen = (collection: string) =>
    collection === "accounts"
      ? accounts !== null
      : collections.some(({ name }) => name === collection);
  return (titles: Titles, collection: string, id: string) => {
    const title = titleIn(titles, collection, id);
    if (title !== undefined) return title || text.untitled;
    return isSeen(collection) ? text.gone : text.hidden;
  };
}

/** Gives a function that says where a link leads: the title of a page, or the address. */
export function useLeadsTo() {
  const titleOf = useTitleOf();
  return (link: string, titles: Titles) => {
    const page = linkedPage(link);
    return page ? titleOf(titles, page.collection, page.id) : plainAddress(link);
  };
}

/**
 * Gives a function that says a value in one line, for a table or a summary. Without titles, it says
 * nothing where it would need one, because visitors may not know what staff call it.
 */
export type Describe = ReturnType<typeof useDescribe>;
export function useDescribe() {
  const text = useWords(words);
  const clock = useClock();
  const titleOf = useTitleOf();
  const leadsTo = useLeadsTo();
  const { locale } = clock;
  const list = new Intl.ListFormat(locale);

  return function describe(
    field: FieldDefinition,
    value: Json | undefined,
    titles: Titles | null,
  ): string {
    if (isBlank(value)) return "";
    switch (field.kind) {
      case "number": {
        const number = readNumber(value);
        return number === undefined ? "" : numberText(number, locale, field.decimals ?? 0);
      }
      case "money":
      case "amount": {
        const money = readMoney(value)?.$money;
        return money ? moneyText(...money, locale) : "";
      }
      case "price":
        return Object.values(readPrice(field.currencies, value).amounts)
          .map(({ $money }) => moneyText(...$money, locale))
          .join(", ");
      case "boolean":
        return readBoolean(value) ? text.yes : text.no;
      case "date":
        return dayText(readText(value) ?? "", locale, clock.today);
      case "time":
        return timeOfDayText(readText(value) ?? "", locale);
      case "datetime": {
        const time = readMoment(value);
        return time === undefined ? "" : formatMoment(time, clock);
      }
      case "select":
        return field.many ? list.format(readTexts(value)) : (readText(value) ?? "");
      case "reference": {
        if (!titles) return "";
        const ids = field.many ? readTexts(value) : [readText(value) ?? ""];
        return list.format(ids.map((id) => titleOf(titles, field.to, id)));
      }
      case "account":
        return titles ? titleOf(titles, "accounts", readText(value) ?? "") : "";
      case "image":
        return readImage(value)?.alt || text.picture;
      case "file":
        return readFile(value)?.name ?? "";
      case "richText":
        return readRichText(value)?.plain ?? "";
      case "transcript":
        return textOfLines(readTranscript(value) ?? []);
      case "link": {
        const link = readText(value) ?? "";
        if (titles) return leadsTo(link, titles);
        return linkedPage(link) ? "" : plainAddress(link);
      }
      case "privateLink":
        return readPrivateLink(value)?.url ?? "";
      case "address":
        return readLines(value).join(", ");
      case "json":
        return JSON.stringify(readJson(value) ?? null);
      case "group": {
        const values = readObject(value) ?? {};
        return Object.entries(field.fields)
          .map(([name, inside]) => describe(inside, values[name], titles))
          .filter(Boolean)
          .join(", ");
      }
      case "list":
      case "blocks": {
        const items = readItems(value);
        const summaries = items.flatMap((item) => {
          const inside =
            field.kind === "list" ? field.fields : (field.types[readText(item.type) ?? ""] ?? {});
          const [first] = Object.entries(inside).flatMap(([name, one]) => {
            const text = describe(one, item[name], titles);
            return text ? [text] : [];
          });
          return first ?? [];
        });
        if (summaries.length) return list.format(summaries);
        return titles ? text.items(items.length) : "";
      }
      default:
        return readText(value) ?? "";
    }
  };
}
