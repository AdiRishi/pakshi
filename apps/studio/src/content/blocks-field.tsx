import { arrayMove } from "@dnd-kit/sortable";
import clsx from "clsx";
import { ArrowDown, ArrowUp, CircleAlert, Plus, Trash2 } from "lucide-react";
import { useRef, useState } from "react";
import { flushSync } from "react-dom";
import { useTranslation } from "react-i18next";

import { Button, IconButton } from "../components/button.tsx";
import { Menu, MenuItem } from "../components/menu.tsx";
import { SortableList, SortableRow } from "../components/sortable.tsx";
import { toasts } from "../components/toasts.tsx";
import { Thumbnail } from "../images/photo.tsx";
import { fieldLabel } from "./entries.ts";
import { useProblem } from "./field-frame.tsx";
import { FieldList } from "./fields.tsx";
import { blankInputs, hasProblem, imagesIn, type Block, type InputOf } from "./inputs.ts";
import { usePlainText } from "./plain-text.ts";
import { useScope, type Amend } from "./scope.ts";

interface BlocksFieldProps {
  path: string;
  input: InputOf<"blocks">;
  onChange: (amend: Amend) => void;
}

export function BlocksField({ path, input, onChange }: BlocksFieldProps) {
  const { t } = useTranslation();
  const { readOnly, problems, attempt } = useScope();
  const list = useRef<HTMLDivElement>(null);
  const blocks = input.value;
  const troubled = () =>
    blocks.filter((_, index) => hasProblem(problems, `${path}.${index}`)).map(({ key }) => key);
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set(troubled()));
  const [shown, setShown] = useState(attempt);
  if (attempt !== shown) {
    setShown(attempt);
    setOpen(new Set([...open, ...troubled()]));
  }

  function amendBlocks(amend: (blocks: readonly Block[]) => readonly Block[]) {
    onChange((current) =>
      current.type === "blocks" ? { ...current, value: amend(current.value) } : current,
    );
  }

  function toggle(key: string) {
    const next = new Set(open);
    if (!next.delete(key)) next.add(key);
    setOpen(next);
  }

  function add(type: string) {
    const fields = input.field.blocks[type];
    if (!fields) return;
    const key = crypto.randomUUID();
    flushSync(() => {
      amendBlocks((current) => [...current, { key, type, known: true, data: blankInputs(fields) }]);
      setOpen(new Set([...open, key]));
    });
    list.current
      ?.querySelector<HTMLElement>(
        `#block-${key} :is(input, textarea, [contenteditable="true"], button)`,
      )
      ?.focus();
  }

  function remove(block: Block, index: number) {
    amendBlocks((current) => current.filter(({ key }) => key !== block.key));
    list.current?.focus();
    const toast = toasts.add({
      title: t("content.blockRemoved", { block: fieldLabel(block.type) }),
      actionProps: {
        children: t("common.undo"),
        onClick: () => {
          amendBlocks((current) => current.toSpliced(index, 0, block));
          toasts.close(toast);
        },
      },
    });
  }

  const types = Object.keys(input.field.blocks);
  const [only] = types.length === 1 ? types : [];
  return (
    <div ref={list} tabIndex={-1} className="outline-none">
      {blocks.length === 0 && <p className="text-muted">{t("content.noBlocks")}</p>}
      <div className={readOnly ? "-ml-3" : "-ml-2.5"}>
        <SortableList
          items={blocks}
          nameOf={({ type }) => fieldLabel(type)}
          disabled={readOnly}
          onStart={() => setOpen(new Set())}
          onChange={(next) => amendBlocks(() => next)}
        >
          {(block, index) => (
            <BlockRow
              key={block.key}
              block={block}
              path={`${path}.${index}`}
              position={{ first: index === 0, last: index === blocks.length - 1 }}
              expanded={open.has(block.key)}
              onToggle={() => toggle(block.key)}
              onChange={(name, amend) =>
                amendBlocks((current) =>
                  current.map((item) => {
                    const inner =
                      item.key === block.key && item.known ? item.data[name] : undefined;
                    return item.known && inner
                      ? { ...item, data: { ...item.data, [name]: amend(inner) } }
                      : item;
                  }),
                )
              }
              onMove={(offset) =>
                amendBlocks((current) => arrayMove([...current], index, index + offset))
              }
              onRemove={() => remove(block, index)}
            />
          )}
        </SortableList>
      </div>
      {!readOnly && (
        <div className="mt-2">
          {only === undefined ? (
            <Menu trigger={<Button icon={<Plus aria-hidden />}>{t("content.addBlock")}</Button>}>
              {types.map((type) => (
                <MenuItem key={type} onClick={() => add(type)}>
                  {fieldLabel(type)}
                </MenuItem>
              ))}
            </Menu>
          ) : (
            <Button icon={<Plus aria-hidden />} onClick={() => add(only)}>
              {t("content.addBlock")}
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

interface BlockRowProps {
  block: Block;
  path: string;
  position: { first: boolean; last: boolean };
  expanded: boolean;
  onToggle: () => void;
  onChange: (name: string, amend: Amend) => void;
  onMove: (offset: -1 | 1) => void;
  onRemove: () => void;
}

function BlockRow({
  block,
  path,
  position,
  expanded,
  onToggle,
  onChange,
  onMove,
  onRemove,
}: BlockRowProps) {
  const { t } = useTranslation();
  const { locale, readOnly, problems } = useScope();
  const plainText = usePlainText();
  const error = useProblem(path);
  const label = fieldLabel(block.type);
  const excerpt = block.known
    ? Object.values(block.data)
        .filter(({ type }) => type !== "boolean" && type !== "media")
        .map(plainText)
        .find(Boolean)
    : t("content.unknownBlock");
  const [image] = block.known ? Object.values(block.data).flatMap(imagesIn) : [];

  return (
    <SortableRow
      id={block.key}
      name={label}
      disabled={readOnly}
      summary={
        <span className="flex min-w-0 flex-1 items-baseline gap-3">
          <span className="shrink-0 font-medium">{label}</span>
          {image && !expanded && <Thumbnail id={image} className="size-6 self-center rounded-sm" />}
          <span
            lang={block.known ? locale : undefined}
            className={clsx("text-muted min-w-0 flex-1 truncate", expanded && "invisible")}
          >
            {excerpt}
          </span>
          {hasProblem(problems, path) && (
            <CircleAlert
              aria-label={t("content.needsAttention")}
              className="text-beak-ink size-4 shrink-0 self-center"
            />
          )}
        </span>
      }
      panel={{
        id: `block-${block.key}`,
        expanded,
        onToggle,
        children: (
          <div className="grid grid-cols-1 gap-6">
            {block.known ? (
              <FieldList
                inputs={block.data}
                names={Object.keys(block.data)}
                prefix={`${path}.data.`}
                onChange={onChange}
              />
            ) : (
              <p className="text-muted text-pretty">{t("content.unknownBlockHelp")}</p>
            )}
            {error && block.known && (
              <p tabIndex={-1} data-problem className="text-danger outline-none">
                {error}
              </p>
            )}
            {!readOnly && (
              <div className="border-line flex flex-wrap items-center gap-1 border-t pt-4">
                <IconButton
                  label={t("content.moveUp")}
                  disabled={position.first}
                  onClick={() => onMove(-1)}
                >
                  <ArrowUp aria-hidden />
                </IconButton>
                <IconButton
                  label={t("content.moveDown")}
                  disabled={position.last}
                  onClick={() => onMove(1)}
                >
                  <ArrowDown aria-hidden />
                </IconButton>
                <div className="ml-auto">
                  <Button variant="quiet" icon={<Trash2 aria-hidden />} onClick={onRemove}>
                    {t("content.removeBlock")}
                  </Button>
                </div>
              </div>
            )}
          </div>
        ),
      }}
    />
  );
}
