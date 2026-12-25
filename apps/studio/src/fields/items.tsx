import { blockLabelOf, isGallery, type Fields } from "@repo/definition";
import { type Json } from "@repo/definition/wire";
import clsx from "clsx";
import { CircleAlert, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "../components/button.tsx";
import { Menu, MenuItem } from "../components/menu.tsx";
import { SortableList, SortableRow } from "../components/sortable.tsx";
import { toasts } from "../components/toasts.tsx";
import { applyChange } from "./change.ts";
import { useDescribe } from "./describe.ts";
import { FieldList, useFrame, type EditProps } from "./edit.tsx";
import { problemsBelow, useEditing } from "./editing.ts";
import { Group } from "./group.tsx";
import {
  readImage,
  readItems,
  readText,
  startingValues,
  type Item,
  type Values,
} from "./values.ts";

/** Another item can have changed since this page was drawn, so each change starts from the list as it is. */
const changeItems = (change: (items: readonly Item[]) => readonly Item[]) => (now?: Json) =>
  change(readItems(now));

/** A list of items of one kind, or the blocks that a page is built from. */
export function ItemsField(props: EditProps<"list" | "blocks">) {
  const { field, value, path, onChange } = props;
  const { t } = useTranslation();
  const { readOnly, problems, tries, titles } = useEditing();
  const describe = useDescribe();
  const frame = useFrame(props);
  const items = readItems(value);
  const troubled = () =>
    items.flatMap(({ id }, index) => (problemsBelow(problems, `${path}.${index + 1}`) ? [id] : []));
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set(troubled()));
  const [seen, setSeen] = useState(tries);
  if (tries !== seen) {
    setSeen(tries);
    setOpen(new Set([...open, ...troubled()]));
  }

  const typeOf = (item: Item) => readText(item.type) ?? "";
  const fieldsOf = (item: Item): Fields =>
    field.kind === "list" ? field.fields : (field.types[typeOf(item)] ?? {});
  const summaryOf = (item: Item) => {
    for (const [name, inside] of Object.entries(fieldsOf(item))) {
      const text = describe(inside, item[name], titles);
      if (text) return text;
    }
    return "";
  };
  const nameOf = (item: Item) =>
    [field.kind === "blocks" && blockLabelOf(field, typeOf(item)), summaryOf(item)]
      .filter(Boolean)
      .join(", ") || t("fields.newItem");

  function toggle(id: string) {
    const next = new Set(open);
    if (!next.delete(id)) next.add(id);
    setOpen(next);
  }

  function add(fields: Fields, extra: Values = {}) {
    const id = crypto.randomUUID();
    const item = { ...startingValues(fields), ...extra, id };
    onChange(changeItems((now) => [...now, item]));
    setOpen(new Set([...open, id]));
    // Its first field is there once React has drawn it.
    requestAnimationFrame(() =>
      document
        .getElementById(`${id}-panel`)
        ?.querySelector<HTMLElement>("input, textarea, select, button, [contenteditable]")
        ?.focus(),
    );
  }

  function remove(item: Item, index: number) {
    onChange(changeItems((now) => now.filter(({ id }) => id !== item.id)));
    toasts.add({
      title: t("fields.removed", { item: nameOf(item) }),
      actionProps: {
        children: t("common.undo"),
        onClick: () => onChange(changeItems((now) => now.toSpliced(index, 0, item))),
      },
    });
  }

  function move(ids: readonly string[]) {
    onChange(
      changeItems((now) =>
        now.toSorted((one, other) => ids.indexOf(one.id) - ids.indexOf(other.id)),
      ),
    );
  }

  const isFull = field.kind === "list" && field.max !== undefined && items.length >= field.max;
  return (
    <Group {...frame}>
      <SortableList
        items={items}
        nameOf={nameOf}
        disabled={readOnly}
        onChange={(moved) => move(moved.map(({ id }) => id))}
      >
        {(item, index) => (
          <SortableRow
            key={item.id}
            id={item.id}
            name={nameOf(item)}
            disabled={readOnly}
            summary={
              <span
                className={clsx(
                  "flex min-w-0 flex-1 gap-3",
                  isGallery(field) ? "items-center" : "items-baseline",
                )}
              >
                {isGallery(field) && <Thumbnail item={item} />}
                {field.kind === "blocks" && (
                  <span className="shrink-0 font-medium">{blockLabelOf(field, typeOf(item))}</span>
                )}
                <span
                  className={
                    field.kind === "blocks" ? "text-muted-foreground truncate" : "truncate"
                  }
                >
                  {summaryOf(item) || (field.kind === "list" && t("fields.newItem"))}
                </span>
                {problemsBelow(problems, `${path}.${index + 1}`) && (
                  <CircleAlert
                    aria-label={t("fields.needsAttention")}
                    className="text-danger size-4 shrink-0 self-center"
                  />
                )}
              </span>
            }
            panel={{
              isOpen: open.has(item.id),
              onToggle: () => toggle(item.id),
              children: (
                <>
                  <FieldList
                    fields={fieldsOf(item)}
                    values={item}
                    prefix={`${path}.${index + 1}.`}
                    onChange={(name, next) =>
                      onChange(
                        changeItems((now) =>
                          now.map((one) =>
                            one.id === item.id
                              ? { ...one, [name]: applyChange(next, one[name]) }
                              : one,
                          ),
                        ),
                      )
                    }
                  />
                  {!readOnly && (
                    <div className="mt-5">
                      <Button icon={<Trash2 aria-hidden />} onClick={() => remove(item, index)}>
                        {t("fields.remove")}
                      </Button>
                    </div>
                  )}
                </>
              ),
            }}
          />
        )}
      </SortableList>
      {!readOnly && !isFull && (
        <div className={items.length ? "mt-2" : undefined}>
          {field.kind === "list" ? (
            <Button icon={<Plus aria-hidden />} onClick={() => add(field.fields)}>
              {t("fields.add")}
            </Button>
          ) : (
            <Menu trigger={<Button icon={<Plus aria-hidden />}>{t("fields.addPart")}</Button>}>
              {Object.entries(field.types).map(([type, fields]) => (
                <MenuItem key={type} onClick={() => add(fields, { type })}>
                  {blockLabelOf(field, type)}
                </MenuItem>
              ))}
            </Menu>
          )}
        </div>
      )}
    </Group>
  );
}

/** The picture of an item that is nothing else. */
function Thumbnail({ item }: { item: Item }) {
  const image = Object.values(item).map(readImage).find(Boolean);
  return (
    <span className="bg-wash size-10 shrink-0 overflow-hidden rounded-md">
      {image && <img src={image.url} alt="" className="size-full object-cover" />}
    </span>
  );
}
