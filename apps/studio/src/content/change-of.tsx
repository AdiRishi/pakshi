import { blockLabelOf, labelOf, type FieldDefinition, type Fields } from "@repo/definition";
import type { Json } from "@repo/definition/wire";
import type { ReactNode } from "react";

import { useDescribe, type Titles } from "../fields/describe.ts";
import { Formatted } from "../fields/formatted.tsx";
import { linesOf, type Line } from "../fields/lines.ts";
import { isLookalike } from "../fields/lookalikes.ts";
import { Show, ShowAll } from "../fields/show.tsx";
import {
  isBlank,
  readFile,
  readImage,
  readItems,
  readObject,
  readText,
  type Item,
  type Values,
} from "../fields/values.ts";
import { useWords } from "../i18n/words.ts";
import { isSame } from "../saving/merge.ts";
import { changesIn, itemChanges, markWords, type Change, type ItemChange } from "./compare.ts";
import { words } from "./editor-words.ts";

interface ChangeProps<Kind extends FieldDefinition["kind"] = FieldDefinition["kind"]> {
  field: Extract<FieldDefinition, { kind: Kind }>;
  before: Json | undefined;
  now: Json | undefined;
  titles: Titles;
  /** What stands above the older one, such as "Online". */
  beforeName: string;
  /** What stands above the newer one, if that isn't how it is now. */
  nowName?: string | undefined;
  /** What items are called, by their ID, where a part of them can't say it. */
  names?: ReadonlyMap<string, string> | undefined;
  /** Whether these are only the words of a language, in items that all languages share. */
  isOnlyWords?: boolean;
}

/** What is different between two values of a field. It never shows two that look the same. */
export function ChangeOf(props: ChangeProps) {
  const text = useWords(words);
  const describe = useDescribe();
  const { field, before, now, titles, beforeName, nowName } = props;
  if (field.kind === "list" || field.kind === "blocks")
    return <ItemChanges {...props} field={field} />;
  if (field.kind === "group")
    return (
      <Inside
        fields={field.fields}
        before={readObject(before) ?? {}}
        now={readObject(now) ?? {}}
        titles={titles}
        beforeName={beforeName}
        nowName={nowName}
      />
    );
  const [oldLines, ownLines] = [linesOf(field, before), linesOf(field, now)];
  if (oldLines && ownLines) return <LineChanges {...props} before={oldLines} now={ownLines} />;

  const looks = (value: Json | undefined) => {
    const image = readImage(value);
    if (image) return `${image.id} ${image.alt}`;
    const file = readFile(value);
    return file ? `${file.name} ${file.bytes}` : describe(field, value, titles);
  };
  return (
    <>
      <Sides
        beforeName={beforeName}
        nowName={nowName}
        before={<ShowFully field={field} value={before} titles={titles} />}
        now={<ShowFully field={field} value={now} titles={titles} />}
      />
      {looks(before) === looks(now) && (
        <p>{field.kind === "file" ? text.otherFile : text.looksSame}</p>
      )}
    </>
  );
}

/** A picture says nothing about its description by itself. */
function ShowFully({
  field,
  value,
  titles,
}: {
  field: FieldDefinition;
  value: Json | undefined;
  titles: Titles;
}) {
  const image = readImage(value);
  if (!image) return <Show field={field} value={value} titles={titles} />;
  return <Formatted field={field} lines={[{ kind: "image", image }]} titles={titles} />;
}

interface SidesProps {
  beforeName: string;
  nowName: string | undefined;
  before: ReactNode;
  now: ReactNode;
}

function Sides({ beforeName, nowName, before, now }: SidesProps) {
  const text = useWords(words);
  return (
    <dl className="grid gap-3 sm:grid-cols-2">
      {(
        [
          [beforeName, before],
          [nowName ?? text.now, now],
        ] as const
      ).map(([name, value]) => (
        <div key={name} className="min-w-0">
          <dt className="text-muted-foreground text-xs">{name}</dt>
          <dd className="min-w-0 wrap-anywhere">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

interface LineChangesProps extends Omit<ChangeProps, "before" | "now"> {
  before: readonly Line[];
  now: readonly Line[];
}

function LineChanges({ field, before, now, titles, beforeName, nowName }: LineChangesProps) {
  const text = useWords(words);
  const changes = changesIn(before, now);
  if (!changes.length) return <p>{text.looksSame}</p>;
  const side = (lines: readonly Line[]) =>
    lines.length ? (
      <Formatted field={field} lines={lines} titles={titles} />
    ) : (
      <span className="text-muted-foreground">{text.nothingHere}</span>
    );
  return (
    <div className="divide-border grid gap-3 divide-y">
      {changes.map((change, place) => {
        const block = blocksOf(change);
        if (block && field.kind === "richText")
          return (
            <Inside
              key={place}
              title={blockLabelOf(field, block.name)}
              fields={field.blocks?.[block.name] ?? {}}
              before={block.before}
              now={block.now}
              titles={titles}
              beforeName={beforeName}
              nowName={nowName}
            />
          );
        const [old, own] = marked(change);
        return (
          <div key={place} className="grid gap-1 pb-3">
            <Sides beforeName={beforeName} nowName={nowName} before={side(old)} now={side(own)} />
            {hasLookalike(linksOf(change.before), linksOf(change.now)) && (
              <p className="text-destructive font-medium">{text.addressLookalike}</p>
            )}
            {isLookalike(wordsOf(change.before), wordsOf(change.now)) && (
              <p className="text-destructive font-medium">{text.wordsLookalike}</p>
            )}
            {wordsOf(change.now) !== "" && wordsOf(change.before) === wordsOf(change.now) && (
              <p className="text-muted-foreground">{text.onlyLooks}</p>
            )}
          </div>
        );
      })}
    </div>
  );
}

const linksOf = (lines: readonly Line[]) =>
  lines.flatMap((line) =>
    line.kind === "words" ? line.runs.flatMap(({ href }) => href ?? []) : [],
  );
const hasLookalike = (before: readonly string[], now: readonly string[]) =>
  now.some((one) => !before.includes(one) && before.some((other) => isLookalike(one, other)));

const wordsOf = (lines: readonly Line[]) =>
  lines
    .flatMap((line) => (line.kind === "words" ? line.runs.map((run) => run.text) : []))
    .join("")
    .replaceAll(/\s+/gu, " ")
    .trim();

function marked({ before, now }: Change): readonly [readonly Line[], readonly Line[]] {
  if (before.length !== now.length) return [before, now];
  const pairs = before.map((old, at): readonly [Line, Line] => {
    const own = now[at] ?? old;
    return old.kind === "words" && own.kind === "words" ? markWords(old, own) : [old, own];
  });
  return [pairs.map(([old]) => old), pairs.map(([, own]) => own)];
}

/** The same block of the site with other values. */
function blocksOf({ before, now }: Change) {
  const [[old, ...moreOld], [own, ...moreOwn]] = [before, now];
  if (moreOld.length || moreOwn.length || old?.kind !== "block" || own?.kind !== "block")
    return undefined;
  return old.block === own.block
    ? { name: own.block, before: old.values, now: own.values }
    : undefined;
}

function ItemChanges({
  field,
  before,
  now,
  names,
  isOnlyWords = false,
  ...props
}: ChangeProps<"list" | "blocks">) {
  const { titles } = props;
  const text = useWords(words);
  const describe = useDescribe();
  // The items themselves stand at what all languages share. Here, a new one only has new words.
  const changes = itemChanges(readItems(before), readItems(now)).map((change) =>
    isOnlyWords && change.now
      ? { ...change, kind: "changed" as const, before: change.before ?? { id: change.now.id } }
      : change,
  );
  if (!changes.length) return <p>{text.looksSame}</p>;
  const typeOf = (item: Item) => readText(item.type) ?? "";
  const fieldsOf = (item: Item): Fields =>
    field.kind === "list" ? field.fields : (field.types[typeOf(item)] ?? {});
  const nameOf = (item: Item) => {
    const said = names?.get(item.id);
    if (field.kind === "blocks")
      return [blockLabelOf(field, typeOf(item)), said].filter(Boolean).join(", ");
    const own = Object.entries(fieldsOf(item)).map(([name, one]) =>
      describe(one, item[name], titles),
    );
    return said ?? (own.find(Boolean) || text.untitled);
  };
  const titleOf = ({ kind, before: old, now: own, places }: ItemChange) => {
    const item = own ?? old;
    return text.itemIs[kind](item ? nameOf(item) : "", ...places);
  };
  return (
    <ul className="divide-border grid gap-3 divide-y">
      {changes.map((change) => {
        const { before: old, now: own } = change;
        const only = own ?? old;
        if (!only) return null;
        return (
          <li key={only.id} className="grid gap-2 pb-3">
            {old && own ? (
              isSame(old, own) ? (
                <h4 className="font-medium">{titleOf(change)}</h4>
              ) : (
                <Inside
                  title={titleOf(change)}
                  fields={fieldsOf(own)}
                  before={old}
                  now={own}
                  {...props}
                  {...{ names, isOnlyWords }}
                />
              )
            ) : (
              <>
                <h4 className="font-medium">{titleOf(change)}</h4>
                <ShowAll fields={fieldsOf(only)} values={only} titles={titles} />
              </>
            )}
          </li>
        );
      })}
    </ul>
  );
}

interface InsideProps {
  title?: string;
  fields: Fields;
  before: Values;
  now: Values;
  titles: Titles;
  beforeName: string;
  nowName?: string | undefined;
  names?: ChangeProps["names"];
  isOnlyWords?: boolean;
}

/** What is different in the fields of one item, of a block, or of the texts for search engines. */
export function Inside({ title, fields, before, now, ...props }: InsideProps) {
  const text = useWords(words);
  const changed = Object.entries(fields).filter(
    ([name]) => !isSame(before[name], now[name]) && !(isBlank(before[name]) && isBlank(now[name])),
  );
  return (
    <div className="grid gap-2 pb-3">
      {title !== undefined && <h4 className="font-medium">{title}</h4>}
      {changed.map(([name, field]) => (
        <div key={name} className="grid gap-1">
          <p className="text-muted-foreground">{labelOf(name, field)}</p>
          <ChangeOf field={field} before={before[name]} now={now[name]} {...props} />
        </div>
      ))}
      {!changed.length && <p>{text.looksSame}</p>}
    </div>
  );
}
