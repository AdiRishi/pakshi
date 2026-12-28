import {
  blockLabelOf,
  insertableBlocks,
  isGallery,
  isTranslated,
  withOtherIds,
  type FieldDefinition,
  type Fields,
} from "@repo/definition";
import { ActionMenu, Button, Disclosure, GroupField, Mark, SortableList, toast } from "@repo/ui";
import { CircleAlert, Plus } from "lucide-react";
import { useEffect, useEffectEvent, useId, useRef, useState } from "react";

import { useWords } from "../i18n/words.ts";
import { useSite } from "../shell/site.ts";
import { applyChange } from "./change.ts";
import { useDescribe } from "./describe.ts";
import { FieldList, useOwn, type EditProps } from "./edit.tsx";
import { type Editing, problemsBelow, useEditing } from "./editing.ts";
import {
  readImage,
  readItems,
  readText,
  startingValues,
  type Item,
  type Values,
} from "./values.ts";
import { words } from "./words.ts";

function useOpenItems(path: string, items: readonly Item[]) {
  const { problems, tries, reached } = useEditing();
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  // A list inside an item is only drawn once that opens, and then it has to open its own item too.
  const [seen, setSeen] = useState<Pick<Editing, "tries" | "reached">>({ tries: 0 });
  if (tries !== seen.tries || reached !== seen.reached) {
    setSeen({ tries, reached });
    // What has a mistake in it, and what somebody wants to get to.
    const wanted = items.filter((_, index) => {
      const place = `${path}.${index + 1}`;
      const isReached = reached !== seen.reached && reached?.path.startsWith(`${place}.`);
      return isReached || (tries !== seen.tries && problemsBelow(problems, place));
    });
    setOpen(new Set([...open, ...wanted.map(({ id }) => id)]));
  }

  const toggle = (id: string, isOpen: boolean) =>
    setOpen((now) => new Set(isOpen ? [...now, id] : [...now].filter((other) => other !== id)));

  return { open, toggle };
}

/** A list of items of one kind, or the blocks that a page is built from. */
export function ItemsField({ value, onChange, ...props }: EditProps<"list" | "blocks">) {
  const { field, path } = props;
  const text = useWords(words);
  const { area, problems, missing = [], names, titles } = useEditing();
  const describe = useDescribe();
  const own = useOwn(props);
  const { languages } = useSite();
  // An item inside another one is as shared as that one, which says it.
  const isShared =
    area === "content" && languages.length > 1 && !isTranslated(field) && !/\.\d+\./u.test(path);
  const hint = [own.hint, isShared && text.sharedItems].filter(Boolean).join(" ") || undefined;
  const items = readItems(value);
  const { open, toggle } = useOpenItems(path, items);
  // An upload or undo can finish after the list changes.
  const change = (how: (items: readonly Item[]) => readonly Item[]) =>
    onChange((now) => how(readItems(now)));

  const typeOf = (item: Item) => readText(item.type) ?? "";
  const fieldsOf = (item: Item): Fields =>
    field.kind === "list" ? field.fields : (field.types[typeOf(item)] ?? {});
  const summaryOf = (item: Item) => {
    const name = names?.get(item.id);
    if (name !== undefined) return name;
    for (const [name, inside] of Object.entries(fieldsOf(item))) {
      const said = describe(inside, item[name], titles);
      if (said) return said;
    }
    return "";
  };
  const titleOf = (item: Item) =>
    field.kind === "blocks"
      ? blockLabelOf(field, typeOf(item))
      : summaryOf(item) || `${text.newItem} ${items.indexOf(item) + 1}`;
  const nameOf = (item: Item) =>
    [titleOf(item), field.kind === "blocks" && summaryOf(item)].filter(Boolean).join(", ");

  /** The item below which somebody chooses what comes next. */
  const [below, setBelow] = useState<string>();
  const added = useRef<string>(undefined);
  const startOf = (type: string): Values => ({
    ...startingValues((field.kind === "blocks" && field.types[type]) || {}),
    type,
  });

  /** Puts it behind another one, or at the end, and opens it. */
  function add(values: Values, behind?: Item) {
    const id = crypto.randomUUID();
    change((now) => {
      const at = now.findIndex((one) => one.id === behind?.id);
      return now.toSpliced(at < 0 ? now.length : at + 1, 0, { ...values, id });
    });
    toggle(id, true);
    setBelow(undefined);
    added.current = id;
  }

  /** What is inside gets IDs of its own too, or a change in the copy would be one in the original. */
  const copyOf = (item: Item): Values =>
    readItems(
      withOtherIds(
        field,
        [item],
        () => crypto.randomUUID(),
        (name) => name,
      ),
    )[0] ?? item;

  /** Goes on in the first field of a new one, once it is there. */
  const goInto = (id: string) => (element: HTMLElement | null) => {
    if (!element || added.current !== id) return;
    added.current = undefined;
    element.querySelector<HTMLElement>("input, textarea, [contenteditable]")?.focus();
  };

  function remove(item: Item) {
    const at = items.indexOf(item);
    change((now) => now.filter(({ id }) => id !== item.id));
    toast.success(text.removed(nameOf(item)), {
      action: {
        label: text.undo,
        onAction: () => change((now) => now.toSpliced(at, 0, item)),
      },
    });
  }

  const move = (ids: readonly string[]) =>
    change((now) => now.toSorted((one, other) => ids.indexOf(one.id) - ids.indexOf(other.id)));

  const isFull = field.kind === "list" && field.max !== undefined && items.length >= field.max;
  return (
    <GroupField {...own} hint={hint}>
      {items.length > 0 && (
        <SortableList
          label={own.label}
          items={items}
          valueOf={({ id }) => id}
          labelOf={nameOf}
          onOrder={(moved) => move(moved.map(({ id }) => id))}
        >
          {(item) => {
            const place = `${path}.${items.indexOf(item) + 1}`;
            return (
              <div ref={goInto(item.id)}>
                <Disclosure
                  title={titleOf(item)}
                  summary={
                    <>
                      {isGallery(field) && <Thumbnail item={item} />}
                      {field.kind === "blocks" && summaryOf(item)}
                      {problemsBelow(problems, place) ? (
                        <CircleAlert
                          aria-label={text.needsAttention}
                          className="text-destructive ms-2 inline size-4"
                        />
                      ) : (
                        missing.some((path) => path.startsWith(`${place}.`)) && (
                          <span className="ms-2">
                            <Mark tone="waiting">{text.isUnfinished}</Mark>
                          </span>
                        )
                      )}
                    </>
                  }
                  isOpen={open.has(item.id)}
                  onOpenChange={(isOpen) => toggle(item.id, isOpen)}
                  end={
                    <ActionMenu
                      variant="quiet"
                      label={text.actionsFor(nameOf(item))}
                      groups={[
                        isFull
                          ? []
                          : [
                              { label: text.duplicate, onAction: () => add(copyOf(item), item) },
                              {
                                label: text.addBelow,
                                onAction: () =>
                                  field.kind === "blocks"
                                    ? setBelow(item.id)
                                    : add(startingValues(field.fields), item),
                              },
                            ],
                        [{ label: text.remove, onAction: () => remove(item) }],
                      ]}
                    />
                  }
                >
                  <div className="pt-2 pb-4">
                    {problems.has(place) && (
                      <p className="text-destructive mb-2">{problems.get(place)?.message}</p>
                    )}
                    {area === "content" && field.kind === "blocks" && (
                      <p className="text-muted-foreground mb-3 text-sm">{text.localSection}</p>
                    )}
                    <FieldList
                      fields={fieldsOf(item)}
                      values={item}
                      prefix={`${place}.`}
                      onChange={(name, next) =>
                        change((now) =>
                          now.map((one) =>
                            one.id === item.id
                              ? { ...one, [name]: applyChange(next, one[name]) }
                              : one,
                          ),
                        )
                      }
                    />
                  </div>
                </Disclosure>
                {field.kind === "blocks" && below === item.id && (
                  <Kinds
                    field={field}
                    onChoose={(type) => add(startOf(type), item)}
                    onCancel={() => setBelow(undefined)}
                  />
                )}
              </div>
            );
          }}
        </SortableList>
      )}
      {!isFull && (
        <div>
          {field.kind === "list" ? (
            <Button
              label={text.add}
              about={own.label}
              icon={<Plus aria-hidden />}
              onAction={() => add(startingValues(field.fields))}
            />
          ) : (
            <ActionMenu
              label={text.addSection}
              groups={[
                insertableBlocks(field).map((type) => ({
                  label: blockLabelOf(field, type),
                  onAction: () => add(startOf(type)),
                })),
              ]}
            >
              <Plus aria-hidden />
              <span>{text.addSection}</span>
            </ActionMenu>
          )}
        </div>
      )}
    </GroupField>
  );
}

interface KindsProps {
  field: Extract<FieldDefinition, { kind: "blocks" }>;
  onChoose: (type: string) => void;
  onCancel: () => void;
}

/** What can come between two sections. */
function Kinds({ field, onChoose, onCancel }: KindsProps) {
  const text = useWords(words);
  const id = useId();
  const box = useRef<HTMLFieldSetElement>(null);
  useEffect(() => box.current?.querySelector("button")?.focus(), []);
  const leave = useEffectEvent((event: KeyboardEvent) => {
    if (event.key === "Escape") onCancel();
  });
  useEffect(() => {
    const asks = box.current;
    asks?.addEventListener("keydown", leave);
    return () => asks?.removeEventListener("keydown", leave);
  }, []);
  return (
    <fieldset
      ref={box}
      aria-labelledby={id}
      className="bg-muted my-1.5 flex flex-wrap items-center gap-2 p-3"
    >
      <p id={id} className="w-full font-semibold">
        {text.whichBelow}
      </p>
      {insertableBlocks(field).map((type) => (
        <Button key={type} label={blockLabelOf(field, type)} onAction={() => onChoose(type)} />
      ))}
      <Button variant="quiet" label={text.cancel} onAction={onCancel} />
    </fieldset>
  );
}

/** The picture of an item that is nothing else. */
function Thumbnail({ item }: { item: Item }) {
  const image = Object.values(item).map(readImage).find(Boolean);
  return (
    <span className="bg-muted inline-block size-8 shrink-0 overflow-hidden align-middle">
      {image && <img src={image.url} alt="" className="size-full object-cover" />}
    </span>
  );
}
